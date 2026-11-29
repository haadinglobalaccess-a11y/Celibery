import { Schema, model, models, type InferSchemaType, type Model, type Types } from 'mongoose';

/**
 * Storefront Customer Support assistant (modules/support-ai).
 *
 * A conversation is reached with a random token known only to the visitor's browser (stored as a
 * SHA-256 hash). When a signed-in customer starts it, it is also bound to that customer and only
 * that customer can continue it. Kept 180 days after the last message (TTL).
 */
const SupportMessageSchema = new Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    text: { type: String, default: '', maxlength: 8000 },
    blocks: { type: Schema.Types.Mixed, default: [] },
    toolTrace: { type: [String], default: [] },
    provider: { type: String, default: '' },
    /** Visitor feedback on an assistant answer. */
    rating: { type: String, enum: ['', 'up', 'down'], default: '' },
    at: { type: Date, default: () => new Date() },
  },
  { _id: true },
);
const SupportConversationSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    customer: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    lang: { type: String, enum: ['ar', 'en'], default: 'ar' },
    messages: { type: [SupportMessageSchema], default: [] },
    /** Failed guest order verifications (order number + email/phone) — capped to stop enumeration. */
    verifyFailures: { type: Number, default: 0 },
    escalated: { type: Boolean, default: false },
    ticket: { type: Schema.Types.ObjectId, ref: 'SupportTicket' },
    negative: { type: Number, default: 0 },
    positive: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);
SupportConversationSchema.index({ lastMessageAt: -1 });
SupportConversationSchema.index({ lastMessageAt: 1 }, { expireAfterSeconds: 180 * 86_400, name: 'support_conversation_ttl' });
export type SupportConversationDoc = InferSchemaType<typeof SupportConversationSchema> & { _id: Types.ObjectId };
export const SupportConversation: Model<SupportConversationDoc> =
  (models.SupportConversation as Model<SupportConversationDoc>) || model<SupportConversationDoc>('SupportConversation', SupportConversationSchema);

/**
 * A request for a human. Guests follow it with the reference plus a secret token (hashed here);
 * signed-in customers also see it in their account. Replies marked visibleToCustomer are shown to them.
 */
export const TICKET_STATUSES = ['open', 'pending', 'resolved', 'closed'] as const;
const TicketReplySchema = new Schema(
  {
    from: { type: String, enum: ['customer', 'staff'], required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    text: { type: String, required: true, maxlength: 4000 },
    /** Staff notes can stay internal. */
    visibleToCustomer: { type: Boolean, default: true },
    at: { type: Date, default: () => new Date() },
  },
  { _id: true },
);
const SupportTicketSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true },
    accessTokenHash: { type: String, required: true, select: false },
    customer: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    contact: {
      name: { type: String, default: '', maxlength: 120 },
      email: { type: String, default: '', maxlength: 200 },
      phone: { type: String, default: '', maxlength: 30 },
    },
    lang: { type: String, enum: ['ar', 'en'], default: 'ar' },
    message: { type: String, required: true, maxlength: 4000 },
    /** Last messages of the chat at the time of the request (text only). */
    transcript: { type: [{ role: String, text: String, at: Date, _id: false }], default: [] },
    conversation: { type: Schema.Types.ObjectId, ref: 'SupportConversation' },
    orderNumber: { type: String, default: '' },
    status: { type: String, enum: TICKET_STATUSES, default: 'open', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    replies: { type: [TicketReplySchema], default: [] },
    lastActivityAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);
SupportTicketSchema.index({ lastActivityAt: -1 });
export type SupportTicketDoc = InferSchemaType<typeof SupportTicketSchema> & { _id: Types.ObjectId };
export const SupportTicket: Model<SupportTicketDoc> = (models.SupportTicket as Model<SupportTicketDoc>) || model<SupportTicketDoc>('SupportTicket', SupportTicketSchema);
