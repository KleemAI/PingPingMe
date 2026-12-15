import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import { TS, TS_NULL } from "../transformers";

/**
 * Voice / video calls in personal chats and groups (open-source LiveKit, see docs/calls-plan.md).
 * The LiveKit room is named after the call id. State: ringing → active → ended (end_reason says why).
 * Table "chat_calls": an older experiment left a different "calls" table in some databases, which sync can't reshape.
 */
@Entity("chat_calls")
@Index(["groupId", "state"]) // "is there a call going on in this group?"
export class CallEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  /** personal | group */
  @Column({ type: "varchar", length: 10 }) kind: string;
  /** personal call: the chat it belongs to (set when the call ends at the latest — the call log goes there) */
  @Index() @Column({ name: "personal_chat_id", type: "varchar", length: 40, nullable: true }) personalChatId: string | null;
  @Column({ name: "group_id", type: "varchar", length: 40, nullable: true }) groupId: string | null;
  /** audio | video */
  @Column({ type: "varchar", length: 5 }) media: string;
  @Column({ name: "created_by", type: "varchar", length: 40 }) createdBy: string;
  /** ringing | active | ended */
  @Index() @Column({ type: "varchar", length: 10 }) state: string;
  /** completed | missed | declined | cancelled | busy | failed | no_answer */
  @Column({ name: "end_reason", type: "varchar", length: 12, nullable: true }) endReason: string | null;
  /** the most people in the room at once (16 video / 32 voice by default), also given to LiveKit */
  @Column({ name: "max_participants", type: "int" }) maxParticipants: number;
  @Column({ name: "created_at", ...TS }) createdAt: number;
  @Column({ name: "answered_at", ...TS_NULL }) answeredAt: number | null;
  @Column({ name: "ended_at", ...TS_NULL }) endedAt: number | null;
  /** everyone's time in the call added up (reports; there is no minute quota on a self-hosted server) */
  @Column({ name: "participant_minutes", type: "int", default: 0 }) participantMinutes: number;
}

/** One person in a call: rung, accepted, declined… One row per person per call. */
@Entity("chat_call_participants")
@Index(["callId", "userId"], { unique: true })
@Index(["userId", "state"]) // "is this person already in a call?" / "what is ringing for me?"
export class CallParticipantEntity {
  @PrimaryColumn({ type: "varchar", length: 40 }) id: string;
  @Index() @Column({ name: "call_id", type: "varchar", length: 40 }) callId: string;
  @Column({ name: "user_id", type: "varchar", length: 40 }) userId: string;
  /** ringing | accepted | declined | missed | busy | left */
  @Column({ type: "varchar", length: 10 }) state: string;
  /**
   * false = never told about the call: they blocked the caller (a "silent ring" — the caller just sees it time out), or a
   * group too big to ring. Such rows never get an event, a push or a call log.
   */
  @Column({ default: true }) rung: boolean;
  /** the signed-in device that accepted / joined (only it gets a room token) */
  @Column({ name: "session_id", type: "varchar", length: 40, nullable: true }) sessionId: string | null;
  @Column({ name: "joined_at", ...TS_NULL }) joinedAt: number | null;
  /**
   * the last accept / join / rejoin on a device. joinedAt keeps the first one (for the call's length); this one gives a
   * rejoining phone its own grace time before the reconcile loop may count it as gone.
   */
  @Column({ name: "entered_at", ...TS_NULL }) enteredAt: number | null;
  @Column({ name: "left_at", ...TS_NULL }) leftAt: number | null;
}


@Entity("call_meetings")
export class CallMeetingEntity {
  @PrimaryColumn({type:"varchar",length:48}) code: string;
  @Index() @Column({type:"varchar",length:40}) owner: string;
  @Column({type:"varchar",length:40,nullable:true,name:"call_id"}) callId: string|null;
  @Column({type:"varchar",length:70}) title: string;
  @Column({type:"varchar",length:5}) media: string;
  @Column({...TS}) starts: number;
  @Index() @Column({...TS}) expires: number;
  @Column({default:false}) reminded: boolean;
  @Column({type:"jsonb",default:()=>"'[]'::jsonb"}) subscribers: string[];
}
