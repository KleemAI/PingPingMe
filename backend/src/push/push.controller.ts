import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import type { User } from "../common/contract";
import { AllowCustomer, CurrentSession, CurrentUser } from "../auth/decorators";
import { forbidden } from "../common/errors";
import { faceCameraEnabled } from "../p2p/face-simulation";
import { PushService } from "./push.service";

/** The phone app registers its Expo push token here after sign-in. */
@Controller("push") @AllowCustomer()
export class PushController {
  constructor(private readonly push: PushService) {}

  @Post("register") @HttpCode(200)
  register(@CurrentUser() u: User, @CurrentSession() sid: string, @Body() b: { token?: string; platform?: string }) {
    return this.push.register(u, sid, b?.token, b?.platform);
  }

  // A separate route makes older servers fail closed instead of registering for every alert.
  @Post("register-seller") @HttpCode(200)
  registerSeller(@CurrentUser() u: User, @CurrentSession() sid: string, @Body() b: { token?: string }) {
    if (!faceCameraEnabled() || !["customer", "reseller"].includes(u.role)) {
      throw forbidden("Seller notifications are unavailable");
    }
    return this.push.register(u, sid, b?.token, "android", true);
  }

  @Post("unregister") @HttpCode(200)
  unregister(@CurrentUser() u: User, @CurrentSession() sid: string, @Body() b: { token?: string }) { return this.push.unregister(u, sid, b?.token); }
}
