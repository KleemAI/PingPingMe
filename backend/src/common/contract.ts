// API contract shared with the web (Next.js) and mobile (React Native) apps.
// Keep in sync with lib/types.ts and mobile/src/lib/types.ts. Timestamps are epoch milliseconds.

// Core records — linked by stable IDs (brief §04 "Core records")

export type Role = "admin" | "agent" | "reseller" | "customer";

export type User = {
  id: string;
  name: string;
  email: string;
  username?: string; // @handle, unique (case-insensitive): random until they pick their own
  usernameClaimed?: boolean; // false → show "Claim your username" (new accounts)
  role: Role;
  resellerId?: string; // for reseller users
  verified?: boolean; // individual P2P seller approval for customers and resellers
  p2pSuspended?: boolean; // customer access restricted by an admin
  sellerApprovedAt?: number; // only present on the signed-in seller
  createdAt?: number; // customers only
  active: boolean;
  passwordHash?: string; // never sent to the browser
  contactId?: string; // customers only: their contact in the team's inbox
};

export type ContactType = "customer" | "business";

export type Company = {
  id: string;
  name: string;
  industry: string;
  gstin?: string;
  address: string;
  website?: string;
};

export type Contact = {
  invitationPending?: boolean;
  id: string;
  name: string;
  phone: string;
  email?: string;
  type: ContactType; // decides which inbox; can be reclassified without losing history
  companyId?: string;
  designation?: string;
  city?: string;
  createdAt: number;
  blockedAt?: number; // team-wide block: their new messages never reach the inbox (team only; never sent to the customer)
  blockedBy?: string; // user id of the team member who blocked them
};

export type Channel = "whatsapp" | "web" | "email";

export type ConversationStatus = "open" | "waiting_customer" | "waiting_reseller" | "resolved";
export type Priority = "low" | "normal" | "high" | "urgent";

export type Conversation = {
  id: string;
  contactId: string;
  channel: Channel;
  status: ConversationStatus;
  priority: Priority;
  assigneeId?: string;
  labels: string[];
  unread: number;
  lastMessageAt: number;
  firstResponseAt?: number;
  createdAt: number;
  resolvedAt?: number;
  disappearSeconds?: number; // disappearing messages timer, 0/absent = off
  pinned?: string[]; // pinned message ids, newest first (team only)
};

export type Attachment = {
  id: string; name: string; size: number; mime: string;
  /** photos: a tiny stand-in shown blurred while the real photo loads — a data:image/jpeg;base64 URL, at most 24 px wide or high */
  preview?: string;
  /** photos: the real size in pixels, so the box has the photo's shape before it loads */
  w?: number; h?: number;
  e2e?: { key: string; nonce: string }; // app-side only: a file of an end-to-end encrypted chat (name / mime / size are the real ones)
};

// audience decides who can EVER see a message
// customer  = customer-facing thread (conversation)
// reseller  = reseller-facing thread (request)
// internal  = team-only note — never sent externally
export type Audience = "customer" | "reseller" | "internal";
export type DeliveryStatus = "queued" | "sent" | "delivered" | "read" | "failed";

/** Only the server creates these shop messages. Private prompts belong to the buyer. */
export type ShopChoice = {
  action: "product" | "plan" | "line" | "pay" | "catalog" | "cart" | "seller" | "history" | "support";
  label: string; detail?: string; disabled?: boolean; value?: string; planId?: string; price?: number; qty?: number;
  imageId?: string;
};
export type ShopCard = {
  kind: "menu" | "catalog" | "plans" | "quantity" | "cart" | "saved" | "payment" | "review" | "order" | "released" | "cancelled";
  reply: string; details?: string; choices?: ShopChoice[]; orderId?: string; reviewId?: string;
  item?: { adId: string; planId: string; price: number; qty: number; fromCart?: boolean; method?: string };
  min?: number; max?: number; needsEmail?: boolean;
};

export type Message = {
  shopCard?: ShopCard;
  taskCard?: TaskChatCard;
  id: string;
  audience: Audience;
  conversationId?: string;
  requestId?: string;
  direction: "in" | "out";
  authorId?: string; // user id when written by a team member / reseller user
  authorName: string;
  text: string;
  attachments: Attachment[];
  status?: DeliveryStatus;
  error?: string;
  retries?: number;
  externalId?: string; // provider message id (dedupe)
  createdAt: number;
  expiresAt?: number; // disappearing message: leaves the chat at this time
  disappeared?: boolean; // admins only: this message has disappeared for everyone else (kept for audit)
  viewOnce?: boolean; // view-once photo / video
  viewedAt?: number; // when the other side opened it
  viewedBy?: string;
  replyTo?: string; // the message this one answers
  forwarded?: boolean;
  editedAt?: number; // "Edited"
  deleted?: boolean; // "This message was deleted"
  fromChat?: boolean; // inbox: a chat reply typed by the team (quotes, order updates and notices are records and never change)
};

export type ResellerStatus = "pending" | "active" | "suspended";
export type Availability = "available" | "busy" | "unavailable";

export type Reseller = {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  categories: string[];
  serviceAreas: string[];
  verification: "unverified" | "in_review" | "verified";
  status: ResellerStatus;
  availability: Availability;
  rating?: number;
  joinedAt: number;
};

export type RequestStatus =
  | "new" | "assigned" | "accepted" | "quoting" | "approved" | "fulfilment" | "completed" | "cancelled";

export type ResellerResponse = "pending" | "accepted" | "declined" | "clarification";

export type Assignment = {
  resellerId: string;
  assignedAt: number;
  assignedBy: string;
  outcome?: "accepted" | "declined" | "reassigned" | "overdue";
  respondedAt?: number;
  reason?: string;
};

export type Request = {
  id: string;
  ref: string;
  conversationId?: string;
  contactId: string;
  title: string;
  requirement: string; // shared with reseller
  category: string;
  area: string;
  quantity?: string;
  priority: Priority;
  status: RequestStatus;
  agentId?: string; // one primary owner
  resellerId?: string; // one active reseller
  resellerResponse?: ResellerResponse;
  responseDueAt?: number;
  assignments: Assignment[];
  followUpAt?: number;
  feedback?: { rating: number; comment?: string };
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  resellerDisappearSeconds?: number; // disappearing messages on the reseller thread (0/absent = off)
};

export type QuoteItem = { name: string; qty: number; unitPrice: number };

export type QuoteRevision = {
  rev: number;
  items: QuoteItem[];
  validUntil: number;
  deliveryEstimate: string;
  notes?: string;
  submittedById: string;
  submittedAt: number;
};

export type QuoteStatus = "submitted" | "sent_to_customer" | "approved" | "rejected" | "superseded";

export type Quote = {
  id: string;
  requestId: string;
  resellerId: string;
  revisions: QuoteRevision[]; // reseller pricing — never auto-forwarded
  markupPct: number; // team margin applied to customer-facing price
  status: QuoteStatus;
  sentToCustomerAt?: number;
  sentById?: string;
  approvedAt?: number;
  approvedById?: string; // who recorded the approval
  approvalNote?: string;
  createdAt: number;
};

export type OrderStatus = "awaiting_approval" | "confirmed" | "in_progress" | "dispatched" | "delivered" | "cancelled";

export type PaymentStatus = "unpaid" | "submitted" | "paid" | "rejected";
export type PaymentMethod = "UPI" | "Bank transfer" | "Cash";

/** Manual payment: the customer pays by UPI / bank and uploads proof; our team confirms it. No gateway, no stored card data. */
export type OrderPayment = {
  status: PaymentStatus;
  method?: PaymentMethod;
  reference?: string; // UPI / bank transaction reference
  proof?: Attachment;
  submittedAt?: number;
  confirmedAt?: number;
  confirmedBy?: string;
  note?: string; // team note, e.g. reason for rejecting
};

export type Order = {
  id: string;
  ref: string;
  requestId: string; // "" for catalogue orders
  quoteId: string; // "" for catalogue orders
  contactId: string;
  resellerId: string; // "" for catalogue orders (fulfilled by our team)
  source?: "quote" | "catalog";
  note?: string;
  payment?: OrderPayment;
  items: QuoteItem[]; // customer-facing prices
  costTotal: number; // reseller cost
  total: number; // customer total
  deliveryEstimate: string;
  status: OrderStatus;
  history: { status: OrderStatus; at: number; by: string; note?: string }[];
  createdAt: number;
  deliveredAt?: number;
};

/**
 * Catalogue entry customers can browse. `price` absent = "ask for price" (quotation flow).
 * Added by our team (live at once) or proposed by a reseller (pending until the team approves and sets the customer price).
 */
export type Product = {
  id: string;
  name: string;
  description: string;
  category: string;
  kind: "product" | "service";
  price?: number; // customer price — never shown to resellers
  unit: string;
  image?: Attachment;
  images?: Attachment[];
  active: boolean;
  status: "pending" | "approved" | "rejected";
  resellerId?: string; // proposed by this reseller — never shown to customers
  resellerPrice?: number; // the reseller's own price — never shown to customers
  reviewNote?: string; // why the team rejected it
  createdAt: number;
  updatedAt: number;
};

/** What a customer sees in the catalogue. */
export type CustomerProduct = Omit<Product, "status" | "resellerId" | "resellerPrice" | "reviewNote">;
/** What a reseller sees about their own proposals (no customer pricing). */
export type ResellerProduct = Omit<Product, "price">;

export type CaseStatus = "open" | "investigating" | "resolution_proposed" | "resolved" | "reopened";

export type MediationCase = {
  id: string;
  ref: string;
  requestId?: string;
  orderId?: string;
  contactId: string;
  category: string;
  title: string;
  description: string;
  ownerId?: string;
  priority: Priority;
  status: CaseStatus;
  targetResponseAt: number;
  evidence: { id: string; from: "customer" | "reseller" | "team"; text: string; attachments: Attachment[]; byId: string; at: number }[];
  proposedResolution?: string;
  resolution?: string;
  remedy?: "none" | "refund" | "replacement" | "credit";
  remedyApproval?: "not_required" | "pending" | "approved" | "rejected"; // status change never moves money
  history: { at: number; by: string; text: string }[];
  createdAt: number;
  resolvedAt?: number;
};

export type Activity = {
  id: string;
  entity: "conversation" | "request" | "order" | "case" | "reseller" | "contact" | "settings" | "user" | "quote";
  entityId: string;
  actorId: string;
  text: string;
  sensitive?: boolean;
  at: number;
};

export type SavedReply = { id: string; shortcut: string; text: string; audience: "customer" | "reseller" };

export type Reminder = {
  id: string;
  entity: "conversation" | "request" | "order" | "case";
  entityId: string;
  text: string;
  dueAt: number;
  ownerId: string;
  done: boolean;
};

export type Settings = {
  business: { name: string; about: string; email: string; phone: string; hours: string; website: string };
  channels: { id: Channel; name: string; status: "connected" | "not_connected" | "error"; detail: string }[];
  notifications: { newMessage: boolean; overdue: boolean; resellerReply: boolean; caseUpdates: boolean; email: boolean };
  rules: {
    firstResponseMinutes: number;
    resellerResponseHours: number;
    caseTargetHours: number;
    defaultMarkupPct: number;
    autoAssignRoundRobin: boolean;
  };
  categories: string[];
  areas: string[];
  labels: { id: string; name: string; color: string }[];
  payment?: { upiId: string; payeeName: string; bank: string }; // shown to customers when they pay
};

export type DB = {
  users: User[];
  customers?: User[]; // self-registered customers (team view)
  companies: Company[];
  contacts: Contact[];
  conversations: Conversation[];
  messages: Message[];
  resellers: Reseller[];
  requests: Request[];
  quotes: Quote[];
  orders: Order[];
  products?: Product[];
  cases: MediationCase[];
  activity: Activity[];
  savedReplies: SavedReply[];
  reminders: Reminder[];
  settings: Settings;
  files: (Attachment & { path: string; uploadedBy: string; at: number })[];
  processedEvents: string[];
  counters: Record<string, number>;
  version: number;
};

// What a reseller is allowed to see about the end customer — "only as needed for the task"
export type MaskedContact = { id: string; name: string; city?: string };

/** A to-do task (own, or shared with everyone by the team). Date/time are the creator's wall clock + UTC offset. */
export type Task = {
  id: string;
  ownerId: string;
  ownerName: string;
  audience: "me" | "everyone";
  title: string;
  note?: string;
  noteHtml?: string; // formatted note (safe HTML subset); note = its plain text
  enc?: string; // in a locked list: title + note encrypted on your device (title is then a placeholder)
  listId?: string; // none = "Default"
  dueDate?: string; // "YYYY-MM-DD"
  dueTime?: string; // "HH:MM" — none = all day (day summary at 8:00)
  tzOffset: number; // creator's getTimezoneOffset() (India = -330)
  repeat: "none" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "custom";
  repeatEvery: number;
  repeatUnit: "day" | "week" | "month" | "year";
  anchorDay?: number; // day of month a monthly / yearly series started on
  assignedBy?: string; // given by someone else (user id)…
  assignedByName?: string;
  status: "pending" | "accepted" | "declined"; // …who the owner accepts or declines; own tasks are "accepted"
  respondedAt?: number;
  lastDoneAt?: number; // last time it was marked done (also for repeating ones)
  muted?: boolean; // the owner turned its notifications off (only the owner sees this)
  done: boolean;
  doneAt?: number;
  createdAt: number;
  updatedAt: number;
};
/** enc: a locked list — its name is encrypted on your device (name is then a placeholder) and so are its to-dos. */
export type TodoNote = { id: string; title: string; note?: string; noteHtml?: string; enc?: string; taskId?: string; updatedAt: number };

export type TaskList = { id: string; name: string; enc?: string; createdAt: number };
/** The key that locks your to-do lists, wrapped with a key made from your To-Do password (see todoLock.ts). */
export type TodoVault = { salt: string; iterations: number; nonce: string; wrapped: string; keyId: string; /** the server keeps a backup of the key (so "forgot password" keeps the data) */ backup?: boolean };
/** Someone you can give a to-do to (team: anyone; resellers and customers: our team). */
export type TaskPerson = { id: string; name: string; kind: "team" | "reseller" | "customer" };

/** A reminder for everyone — phones show it as a notification at `dueAt`. */
export type Broadcast = { id: string; title: string; message?: string; dueAt: number; createdBy: string; createdByName: string; createdAt: number };

export type TeamState = {
  sellerReviewEnabled?: boolean;
  scope: "team";
  me: User;
  db: Omit<DB, "processedEvents" | "counters" | "files">;
  broadcasts: Broadcast[];
  tasks: Task[]; // own tasks + tasks the team shared with everyone
  taskLists: TaskList[];
  assignedTasks?: Task[]; // to-dos you gave to others (with their status)
  taskPeople?: TaskPerson[]; // who you can give a to-do to
  todoNotes?: TodoNote[];
  todoVault?: TodoVault; // set once you create a To-Do password
  chatPrefs?: ChatPrefs; // pinned chats, folders, marked unread (personal chats, groups, the team inbox)
};

export type ResellerState = {
  scope: "reseller";
  me: User;
  reseller: Reseller;
  requests: Request[];
  messages: Message[]; // only audience=reseller on own requests
  quotes: Quote[];
  orders: Omit<Order, "items" | "total">[]; // no customer pricing
  contacts: MaskedContact[];
  categories: string[];
  products: ResellerProduct[]; // their own catalogue proposals
  broadcasts: Broadcast[]; // reminders for everyone
  tasks: Task[]; // own tasks + tasks the team shared with everyone
  taskLists: TaskList[];
  assignedTasks?: Task[]; // to-dos you gave to others (with their status)
  taskPeople?: TaskPerson[]; // who you can give a to-do to
  todoNotes?: TodoNote[];
  todoVault?: TodoVault; // set once you create a To-Do password
  version: number;
};

/** What a customer may see about an order: their own prices and payment — never reseller cost or reseller identity. */
export type CustomerOrder = Omit<Order, "costTotal" | "resellerId" | "quoteId" | "requestId"> & { quoteValidUntil?: number };

/** A price request the customer sent (shown in "My requests"). */
export type CustomerRequest = { id: string; ref: string; title: string; status: RequestStatus; quantity?: string; createdAt: number; updatedAt: number };

/** A self-registered customer: the catalogue, their chat with our team, their price requests. (P2P has its own GET /p2p.) */
export type CustomerState = {
  supportFilter?: { status: ConversationStatus; assigned: boolean };
  scope: "customer";
  me: User;
  profile: Contact;
  conversationId?: string; // their web chat with our team (created on the first message)
  disappearSeconds?: number; // disappearing messages timer of that chat (0/absent = off)
  messages: Message[]; // customer-facing messages of all their conversations — never internal notes
  products: CustomerProduct[];
  categories: string[];
  areas: string[];
  requests: CustomerRequest[];
  business: { name: string; phone: string; email: string; hours: string };
  broadcasts: Broadcast[]; // reminders for everyone
  tasks: Task[]; // own tasks + tasks the team shared with everyone
  taskLists: TaskList[];
  assignedTasks?: Task[]; // to-dos you gave to others (with their status)
  taskPeople?: TaskPerson[]; // who you can give a to-do to
  todoNotes?: TodoNote[];
  todoVault?: TodoVault; // set once you create a To-Do password
  chatPrefs?: ChatPrefs; // pinned chats, folders, marked unread (personal chats, groups, the team inbox)
  version: number;
};

// ---------------------------------------------------------------------------------------------
// P2P market — any signed-in user can buy; team and resellers can sell, customers once our team has verified them.
// Money moves directly between the two people (UPI / bank); the platform holds the stock and keeps the record.

export type P2PKind = "team" | "reseller" | "customer";
export type P2PPaymentMethod = "UPI" | "IMPS" | "Bank transfer";
export type P2PPayTo = { upi?: string; bank?: string; accountName: string };

/** A user as seen on the market. Stats are computed from their orders. */
export type P2PMerchant = {
  shopBot?: boolean;
  id: string;
  name: string;
  kind: P2PKind;
  verification: "none" | "verified";
  verified: boolean;
  trades: number; // completed orders (as buyer or seller)
  cancelled: number; // orders they cancelled or let expire as the buyer
  ratingsPos: number; // positive ratings received as seller
  ratingsTotal: number;
  avgReleaseMin: number;
  avgReleaseSec?: number; // average time from "paid" to delivered (released), in seconds
  sales?: number; // completed orders as the seller ("deliveries")
  joinedAt: number;
  payTo?: P2PPayTo; // only your own, and the seller's on your open purchases
};

/** Automatic (digital) delivery of a sell ad: a link and/or one file. */
export type P2PDelivery = { link?: string; file?: Attachment };
/** One option of a listing, e.g. "3 months" at its own price. */
export type P2PPlan = { id: string; label: string; price: number; soldOut?: boolean };
export type P2PAd = {
  id: string;
  merchantId: string;
  side: "sell" | "buy"; // sell = merchant sells (Buy tab) · buy = merchant wants to buy (Sell tab)
  product: string;
  price: number;
  totalQty: number;
  availableQty: number;
  minAmount: number;
  maxAmount: number;
  payments: P2PPaymentMethod[];
  payWindowMin: number;
  terms?: string;
  category?: string; // e.g. "Courses", "AI tools"
  image?: { id: string; name: string; size: number; mime: string };
  images?: { id: string; name: string; size: number; mime: string }[];
  unit?: string; // shown next to the price: "/ month", "Full course", "S-XL"
  plans?: P2PPlan[]; // options with their own price (e.g. 1 month · 3 months); the order picks one
  ratingsPos?: number; // buyers' ratings of this product (👍 out of all ratings on its orders)
  ratingsTotal?: number;
  askEmail?: boolean; // sell ads: the buyer gives an email (e.g. for activation) when ordering
  autoDelivery?: boolean; // sell ads: the product is delivered automatically once the seller releases
  delivery?: P2PDelivery; // the ad owner only (to edit it); never sent to other users
  featured: boolean;
  online: boolean;
  pendingReason?: "verification" | "payment"; // private to the seller
  createdAt: number;
};

export type P2POrderStatus = "pending_payment" | "paid" | "completed" | "cancelled" | "appeal";
export type P2PMessage = { id: string; from: "buyer" | "seller" | "system"; text: string; attachments: Attachment[]; at: number };

export type P2POrder = {
  id: string;
  ref: string;
  adId: string;
  buyerId: string;
  sellerId: string;
  product: string;
  qty: number;
  price: number;
  amount: number;
  paymentMethod: P2PPaymentMethod;
  status: P2POrderStatus;
  createdAt: number;
  expiresAt: number;
  paymentExtensionHours: 0 | 2 | 48;
  paidAt?: number;
  proof?: Attachment;
  proofName?: string;
  releasedAt?: number;
  cancelledAt?: number;
  cancelReason?: string;
  appealReason?: string;
  appealResolution?: string;
  rating?: "positive" | "negative";
  buyerEmail?: string; // when the ad asked for one
  autoDelivery?: boolean; // the ad delivers automatically
  delivery?: P2PDelivery; // the seller always; the buyer only once the order is completed
  messages: P2PMessage[];
};

export type SellerReview = {
  status: "pending" | "changes" | "email_pending" | "approved";
  reason?: string;
};
export type SellerApplication = {
  id: string;
  name: string;
  role: "customer" | "reseller";
  email: string;
  status: "pending" | "email_pending";
  submittedAt: number;
  documents: ("pdf" | "jpg" | "png")[];
};

/** GET /p2p — the market for the signed-in user. `appeals` is filled for the team only. */
export type P2PState = {
  cart: { adId: string; sellerId: string; planId: string; qty: number }[];
  cancellations: { today: number; limit: number; nextBlockHours: number };
  sellerReview?: SellerReview;
  sellerApplications?: SellerApplication[]; // only admins receive the review queue
  /** Private development fixture for the signed-in seller. Never grants selling rights. */
  faceSimulation?: "ready" | "failed" | "passed";
  faceCamera?: "ready" | "passed" | "no_face" | "multiple" | "motion";
  version: number;
  meId: string;
  merchants: P2PMerchant[];
  ads: P2PAd[];
  orders: P2POrder[]; // your own (as buyer or seller)
  appeals: P2POrder[];
};

export type AppState = TeamState | ResellerState | CustomerState;

/** A signed-in device of the current account (Settings → Linked devices). At most 50 at a time. */
export type LinkedDevice = { id: string; name: string; kind: "web" | "mobile" | "api"; ip: string; createdAt: number; lastSeenAt: number; current: boolean };

/** Someone available for personal chat. `hint` displays their @username. */
export type Person = { photo?: string; id: string; name: string; role: "customer" | "team" | "reseller"; username?: string; hint?: string; hasCatalog?: boolean; shopOnly?: boolean; blocked?: boolean /* search: you blocked them */ };
/** An end-to-end encrypted message (personal chats and groups) — see backend/src/common/e2e.ts. */
export type E2EEnvelope = { v: 1; from: string; fromKey: string; nonce: string; ct: string; keys: Record<string, string> };
/** Assignment snapshot. A response changes this same chat entry, even after a decline leaves the list. */
export type TaskChatCard = Pick<Task, "id" | "title" | "dueDate" | "dueTime" | "tzOffset"> & {
  status: Task["status"] | "withdrawn";
  automatic?: boolean;
};
export type PersonalMessage = {
  shopCard?: ShopCard;
  taskCard?: TaskChatCard;
  id: string; chatId: string; authorId: string; text: string; attachments: Attachment[]; createdAt: number;
  expiresAt?: number; viewOnce?: boolean; viewedAt?: number;
  e2e?: E2EEnvelope; // encrypted: text is empty, the app decrypts this
  undelivered?: boolean; // your message wasn't delivered (show a single tick, never "read")
  replyTo?: string; // id of the message this one answers (same chat; the app shows a quote of it)
  forwarded?: boolean; // shown as "Forwarded"
  editedAt?: number; deleted?: boolean; // "Edited" / "This message was deleted"
  call?: CallLog; // a call log line ("Missed voice call", "Voice call · 4:12"); text has the same words for older apps
};
export type PersonalChat = { id: string; with: Person; lastMessageAt: number; unread: number; theirReadAt?: number; disappearSeconds?: number; messages: PersonalMessage[];
  autoAcceptTasks?: boolean; // only my permission for incoming tasks
  tasksOnly?: boolean;
  blocked?: boolean; // you blocked this person: they can't message you, you can't message them until you unblock
  pinned?: string[]; // pinned message ids, newest first (at most 50) — both people see them
};
/** GET /people: your chats, groups, communities and the people you blocked (only your own list). */
export type PeoplePayload = { chats: PersonalChat[]; groups: GroupChat[]; communities: Community[]; blocked: Person[]; starred?: StarredMessage[] };
/** A message you starred (only you see your stars). Find it in `chats` / `groups` by chatId + messageId. */
export type StarredMessage = { messageId: string; kind: "pm" | "group" | "conv"; chatId: string; starredAt: number };
/**
 * A message written now and sent by the server later ("schedule send"). Only its author sees it until it goes out;
 * then it is an ordinary message in the chat. kind: pm (target = the other person's user id), group (group id),
 * conv (team: inbox conversation id), chat (customer: their own chat with our team, no target).
 */
export type ScheduledKind = "pm" | "group" | "conv" | "chat";
export type ScheduledMessage = {
  id: string; kind: ScheduledKind; targetId: string; text: string; e2e?: E2EEnvelope; attachments: Attachment[];
  viewOnce?: boolean; audience?: "customer" | "internal"; sendAt: number; state: "scheduled" | "failed"; error?: string;
  createdAt: number; editedAt?: number;
  /**
   * Repeats: weekdays 0 = Sun … 6 = Sat (sorted, 1–7 of them; all 7 = every day), at the same wall-clock time in `tz`
   * (an IANA zone, e.g. "Asia/Kolkata"). After each send it stays "scheduled" with sendAt moved to the next one.
   * Absent = sends once.
   */
  repeat?: number[]; tz?: string;
};

/**
 * Your chat list settings (only you see them; the phone and the web share them): pinned chats (at most 50, on top),
 * your folders (at most 10, names up to 24 characters) and which chats are in them, chats you marked unread.
 * kind: pm = personal chat id · group = group id · conv = team inbox conversation id. Sent with GET /state.
 * Actions: chat.pin / chat.unread { kind, id, on }, chat.clear { kind: pm | group, id }, chat.folder { kind, id, folderId, on },
 * folder.save { id?, name } → id, folder.delete { id }.
 */
export type ChatKind = "pm" | "group" | "conv";
export type ChatFolder = { id: string; name: string };
export type ChatPref = { archived?: boolean; mutedUntil?: number; deletedAt?: number; clearedAt?: number; kind: ChatKind; id: string; pinnedAt?: number; folders?: string[]; unread?: boolean };
export type ChatPrefs = { folders: ChatFolder[]; chats: ChatPref[] };

/** Group chats. `messages` start from when you joined; view-once files show only until you opened them. */
export type GroupMember = Person & { admin: boolean };
export type GroupMessage = {
  id: string; authorId: string; authorName: string; text: string; attachments: Attachment[]; createdAt: number; system?: boolean;
  expiresAt?: number; viewOnce?: boolean; viewedAt?: number; opened?: number; // opened = how many members opened a view-once message
  e2e?: E2EEnvelope; // encrypted: text is empty, the app decrypts this
  replyTo?: string; forwarded?: boolean; // reply quote / "Forwarded", as in personal chats
  editedAt?: number; deleted?: boolean;
  call?: CallLog; // a group call log line (system message)
};
export type GroupChat = {
  photo?: string;
  id: string; name: string; members: GroupMember[]; admin: boolean; lastMessageAt: number; unread: number; disappearSeconds?: number; messages: GroupMessage[];
  communityId?: string; communityName?: string; announcement?: boolean; // announcement group of a community
  adminsOnly?: boolean;
  canSend: boolean;
  /**
   * memberCount = the real number of members. Groups of up to E2E_GROUP_LIMIT (1,000) list every member in `members` and are
   * end-to-end encrypted; above that the group is `large`: `members` is only a page (admins + the first 200), messages are
   * not end-to-end encrypted (send { text }, never e2e) and only the last 200 are listed. Find others with GroupMembersPage.
   */
  memberCount: number; large?: boolean;
  pinned?: string[]; // pinned message ids, newest first (at most 50) — everyone in the group sees them
};
/** GET /people/groups/:id/members?q=&offset= → 50 members at a time (admins first), matching a username; next = the offset for more. */
export type GroupMembersPage = { members: GroupMember[]; next?: number };
/** A community: groups under one roof + an announcement group. `groups` lists all of them (member = you're in it). */
export type Community = {
  id: string; name: string; description?: string; admin: boolean; announcementGroupId: string; memberCount: number;
  groups: { id: string; name: string; member: boolean; announcement: boolean; memberCount: number }[];
};

/**
 * Voice / video calls (open-source LiveKit) in personal chats and groups — /api/v1/calls, see docs/calls-plan.md.
 * Socket.IO "call:incoming" | "call:update" | "call:ended" carry `{ call: CallView }`.
 */
export type CallMedia = "audio" | "video";
export type CallState = "ringing" | "active" | "ended";
export type CallEndReason = "completed" | "missed" | "declined" | "cancelled" | "busy" | "failed" | "no_answer";
export type CallPartState = "ringing" | "accepted" | "declined" | "missed" | "busy" | "left";
export type CallView = {
  id: string; kind: "personal" | "group"; media: CallMedia; state: CallState; endReason?: CallEndReason;
  createdBy: { id: string; name: string };
  personalChatId?: string; peer?: { id: string; name: string }; // personal: the other person, from the viewer's side
  groupId?: string; groupName?: string;
  participants: { userId: string; name: string; state: CallPartState }[];
  createdAt: number; ringStartedAt?: number; ringSeconds?: number; answeredAt?: number; endedAt?: number; durationMs?: number;
};
/** How a device joins the LiveKit room: connect to `url` with `token` (valid 2 minutes, for this device only). */
export type CallJoin = { url: string; token: string; room: string; identity: string };
/** The call log line written into the chat when a call ends. participants = how many people were in the call. */
export type CallLog = { callId: string; media: CallMedia; outcome: CallEndReason; durationMs: number; participants: number };

/** username.check → is this @handle free? When it isn't (or isn't allowed), up to 4 free names close to it. */
export type UsernameCheck = { username: string; available: boolean; error?: string; suggestions: string[] };
