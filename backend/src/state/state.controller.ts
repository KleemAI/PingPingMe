import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import type { User } from "../common/contract";
import { AllowCustomer, CurrentUser } from "../auth/decorators";
import { ActionsService } from "./actions.service";
import { StateService } from "./state.service";
import { StateCache } from "./state-cache.service";

@Controller() @AllowCustomer()
export class StateController {
  constructor(private readonly state: StateService, private readonly actions: ActionsService, private readonly cache: StateCache) {}

  /** Everything the signed-in user may see. `?v=<version>` → `{ unchanged: true }` when nothing changed (cheap poll). */
  @Get("state")
  async get(@CurrentUser() u: User, @Query("v") v?: string) {
    const version = await this.state.version();
    if (v && Number(v) === version) return { unchanged: true, version };
    // the same data for this person was put together a moment ago (Redis): no 20-odd database reads
    const cached = await this.cache.get<{ version: number; state: unknown }>(version, u);
    if (cached) return cached;
    const builtAt = Date.now();
    // (the account again, read after the version: `u` was read by the sign-in check, before it)
    const [state, now] = await Promise.all([this.state.forUser(u), this.state.currentUser(u.id)]);
    const payload = { version: state.scope === "team" ? state.db.version : state.version, state };
    // keep a copy only when nothing was written while it was read (the version, read before and with the data, is the
    // same, and so is the account) — so a copy can never hold older data than its version says
    if (payload.version === version && now && JSON.stringify(now) === JSON.stringify(u)) void this.cache.set(version, u, payload, builtAt);
    return payload;
  }

  /** `{ type, payload }` — see GET /actions for the commands your role may run. */
  @Post("actions") @HttpCode(200)
  async act(@CurrentUser() u: User, @Body() body: { type?: string; payload?: Record<string, unknown> }) {
    const type = String(body?.type ?? "");
    const { result, version } = await this.actions.runWithVersion(u, type, body?.payload ?? {});
    return { ok: true, result, ...((type.startsWith("task.") || type === "pm.read" || type === "p2p.shop.message" || type === "p2p.shop.turn" || type === "p2p.shop.toggle") && { version }) };
  }

  @Get("actions")
  catalog(@CurrentUser() u: User) {
    return { actions: this.actions.catalog(u) };
  }
}
