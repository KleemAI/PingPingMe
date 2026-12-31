import {RateLimiter} from "../security/rate-limiter.service";
import { Body, Controller, Get, Headers, HttpCode, Post, Req, type RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import type { User } from "../common/contract";
import { AllowCustomer, CurrentUser, Public } from "../auth/decorators";
import { AdvertisingService } from "./advertising.service";
import { BillingService } from "./billing.service";

@Controller("advertising")
@AllowCustomer()
export class AdvertisingController {
  constructor(private readonly ads:AdvertisingService, private readonly billing:BillingService,private readonly limiter:RateLimiter) {}

  @Get()
  dashboard(@CurrentUser() user:User) { return this.ads.dashboard(user); }

  @Post("account") @HttpCode(200)
  account(@CurrentUser() user:User) { return this.ads.ensureAccount(user); }

  @Post("rates")
  rates(@CurrentUser() user:User,@Body() body:unknown) { return this.ads.rates(user,body); }

  @Post("audiences")
  audiences(@CurrentUser() user:User,@Body() body:unknown) { return this.ads.audiences(user,body); }

  @Post("choice") @HttpCode(200)
  choice(@CurrentUser() user:User,@Body() body:unknown) { return this.ads.choice(user,body); }

  @Post("preferences")
  preferences(@CurrentUser() user:User,@Body() body:unknown,@Req() req:Request) {
    return this.ads.preferences(user,body,req.ip,req.headers["accept-language"]);
  }

  @Post("feed") @HttpCode(200)
  feed(@CurrentUser() user:User){return this.ads.feed(user);}

  @Post("feedback") @HttpCode(200)
  feedback(@CurrentUser() user:User,@Body() body:unknown){return this.ads.feedback(user,body);}

  @Post("activity")
  activity(@CurrentUser() user:User,@Body() body:unknown){return this.ads.activity(user,body);}

  @Post("bids")
  async bid(@CurrentUser() user:User,@Body() body:unknown) {
    await this.limiter.take("ads:submit:"+user.id,{limit:10,windowMs:60000},"Too many ad submissions");
    return this.ads.bid(user,body);
  }

  @Post("change")
  change(@CurrentUser() user:User,@Body() body:unknown) { return this.ads.change(user,body); }

  @Post("simulate") @HttpCode(200)
  simulate(@CurrentUser() user:User,@Body() body:unknown) { return this.ads.simulate(user,body); }

  @Post("decision") @HttpCode(200)
  decision(@CurrentUser() user:User,@Body() body:unknown,@Req() req:Request) {
    return this.ads.decision(user,body,req.ip,req.headers["accept-language"]);
  }

  @Post("events") @HttpCode(200)
  event(@CurrentUser() user:User,@Body() body:unknown) { return this.ads.event(user,body,true); }

  @Post("traffic") @HttpCode(200)
  traffic(@CurrentUser() user:User,@Body() body:unknown){return this.ads.traffic(user,body);}

  @Post("checkout")
  async checkout(@CurrentUser() user:User,@Body() body:unknown) {
    await this.limiter.take("ads:checkout:"+user.id,{limit:5,windowMs:60000},"Too many checkout attempts");
    return this.billing.checkout(user,body);
  }

  @Post("stripe") @Public() @HttpCode(200)
  stripe(@Req() req:RawBodyRequest<Request>,@Headers("stripe-signature") signature:string) {
    return this.billing.webhook(req.rawBody!,signature);
  }
}
