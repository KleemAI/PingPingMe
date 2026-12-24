import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm";
import { ResellerEntity } from "./reseller.entity";
import { TS, TS_NULL } from "../transformers";

@Entity("users")
export class UserEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Column({ type: "text", nullable: true, select: false }) photo: string | null;
  @Column({ type: "varchar", length: 200 }) name: string;
  @Index({ unique: true }) @Column({ type: "varchar", length: 200 }) email: string;
  /** @handle as they typed it (e.g. "Orange_1"). Every account gets a random one (kusamaburrito2422) until they pick their own. */
  @Column({ type: "varchar", length: 30, nullable: true }) username: string | null;
  /** lower-case copy of `username`: makes usernames unique without regard to case */
  @Index({ unique: true }) @Column({ name: "username_key", type: "varchar", length: 30, nullable: true }) usernameKey: string | null;
  /** false = a new account still on its random username → the app shows "Claim your username" once */
  @Column({ name: "username_claimed", default: true }) usernameClaimed: boolean;
  /** admin | agent | reseller */
  @Column({ type: "varchar", length: 20 }) role: string;
  @Index() @Column({ name: "reseller_id", type: "varchar", length: 40, nullable: true }) resellerId: string | null;
  @ManyToOne(() => ResellerEntity, { onDelete: "SET NULL", nullable: true, createForeignKeyConstraints: true })
  @JoinColumn({ name: "reseller_id" }) reseller?: ResellerEntity;
  @Column({ default: true }) active: boolean;
  /** Admin restriction, independent of the automatic cancellation limit. */
  @Column({ name: "p2p_suspended", default: false }) p2pSuspended: boolean;
  /** Individual P2P seller approval for customers and resellers. */
  @Column({ default: false }) verified: boolean;
  @Column({ name: "verified_at", ...TS_NULL }) verifiedAt: number | null;
  /** customers only: their contact + web conversation, so their messages reach the team inbox */
  @Column({ name: "contact_id", type: "varchar", length: 40, nullable: true }) contactId: string | null;
  /** the person proved the email is theirs (code sent by email). Accounts made by our team count as verified. */
  @Column({ name: "email_verified", default: true }) emailVerified: boolean;
  /** Bound to the address that the customer actually verified, excluding legacy auto-confirmations. */
  @Column({ name: "recovery_email", type: "varchar", length: 200, nullable: true }) recoveryEmail: string | null;
  @Column({ name: "password_hash", type: "varchar", length: 200, select: true }) passwordHash: string;
  @CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
}

/** One-time code emailed to confirm an address. Only a hash is stored; a few wrong tries make it unusable. */
@Entity("email_codes")
export class EmailCodeEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index() @Column({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  @Column({ name: "code_hash", type: "varchar", length: 64 }) codeHash: string;
  @Column({ type: "int", default: 0 }) attempts: number;
  @Column({ name: "expires_at", ...TS }) expiresAt: number;
  @Index() @Column({ name: "created_at", ...TS }) createdAt: number;
}
