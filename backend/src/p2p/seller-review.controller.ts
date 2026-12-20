import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Post, Res, UploadedFiles, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileFieldsInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { AdminOnly, CurrentUser, Roles, AllowCustomer } from "../auth/decorators";
import type { User } from "../common/contract";
import type { Payload } from "../common/util";
import { UploadLimitGuard } from "../security/upload-limit.guard";
import { MAX_REVIEW_SIZE, type Evidence } from "./review-files";
import { SellerReviewService } from "./seller-review.service";

@Controller("p2p/reviews")
export class SellerReviewController {
  constructor(private readonly reviews: SellerReviewService) {}

  @Post() @HttpCode(200) @AllowCustomer() @Roles("customer", "reseller")
  @UseGuards(UploadLimitGuard)
  @UseInterceptors(FileFieldsInterceptor([{ name: "identity", maxCount: 1 }, { name: "statement", maxCount: 3 }], {
    limits: { fileSize: MAX_REVIEW_SIZE + 1, files: 4, fields: 1, fieldSize: 16 },
  }))
  submit(@CurrentUser() u: User, @UploadedFiles() files: Evidence, @Body("consent") consent?: unknown) {
    return this.reviews.submit(u, files ?? {}, consent === "true");
  }

  @Get(":id/files/:slot") @AdminOnly()
  async download(@CurrentUser() u: User, @Param("id", ParseUUIDPipe) id: string,
    @Param("slot", ParseIntPipe) slot: number, @Res() res: Response) {
    const file = await this.reviews.document(u, id, slot);
    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Disposition": 'attachment; filename="' + (slot === 0 ? "identity" : "statement-" + slot) + '.' + file.ext + '"',
    });
    res.type(file.ext).send(file.data);
  }

  @Post(":id") @HttpCode(200) @AdminOnly()
  decide(@CurrentUser() u: User, @Param("id", ParseUUIDPipe) id: string, @Body() body: Payload) {
    return this.reviews.decide(u, id, body);
  }
}
