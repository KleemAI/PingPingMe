import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import Stripe from "stripe";
import { DataSource } from "typeorm";
import { z } from "zod";
import type { User } from "../common/contract";
import { Advertiser, AdPayment } from "../database/entities/advertising.entity";
import { parse } from "./auction";

@Injectable()
export class BillingService {
  constructor(private readonly db: DataSource) {}

  get prepaid() { return process.env.ZENAD_BILLING === "stripe"; }

  get mode() {
    if (!this.prepaid) return "statement";
    return process.env.ZENAD_STRIPE_SECRET_KEY && process.env.ZENAD_STRIPE_WEBHOOK_SECRET &&
      process.env.ZENAD_WEB_ORIGIN ? "stripe" : "unavailable";
  }

  private client() {
    if (this.mode!=="stripe") throw new ServiceUnavailableException("Stripe is not configured");
    return new Stripe(process.env.ZENAD_STRIPE_SECRET_KEY!);
  }

  async checkout(u:User, raw:unknown) {
    const {cents}=parse(z.object({cents:z.number().int().min(500).max(1000000)}).strict(),raw);
    if (!await this.db.getRepository(Advertiser).existsBy({userId:u.id,status:"approved"})) throw new ForbiddenException();
    const stripe=this.client();
    const origin=new URL(process.env.ZENAD_WEB_ORIGIN!);
    if (origin.protocol!=="https:" && origin.hostname!=="localhost") throw new ServiceUnavailableException("Invalid checkout origin");
    const back=origin.origin+"/p2p/advertising";
    const session=await stripe.checkout.sessions.create({
      mode:"payment", payment_method_types:["card"], success_url:back+"?checkout=complete",cancel_url:back,
      metadata:{purpose:"zenad-credit",account:u.id},
      line_items:[{quantity:1,price_data:{currency:"usd",unit_amount:cents,product_data:{name:"Advertising credit"}}}],
    });
    return {url:session.url};
  }

  async webhook(body: Buffer, signature: string) {
    const stripe=this.client();
    let event:Stripe.Event;
    try {
      event=stripe.webhooks.constructEvent(body,signature,process.env.ZENAD_STRIPE_WEBHOOK_SECRET!);
    } catch { throw new BadRequestException("Invalid Stripe signature"); }
    if (event.type!=="checkout.session.completed") return {ok:true};
    const session=event.data.object;
    if (session.metadata?.purpose!=="zenad-credit" || session.mode!=="payment" ||
        session.payment_status!=="paid" || session.currency!=="usd" || !session.amount_total) return {ok:true};
    const ownerId=session.metadata.account, amountMicros=session.amount_total*10000;
    await this.db.transaction(async tx=>{
      const inserted=await tx.createQueryBuilder().insert().into(AdPayment)
        .values({id:session.id,ownerId,amountMicros}).orIgnore().returning("id").execute();
      if (!inserted.raw.length) return;
      const result=await tx.increment(Advertiser,{userId:ownerId},"balanceMicros",amountMicros);
      if (!result.affected) throw new BadRequestException("Unknown advertiser");
    });
    return {ok:true};
  }
}
