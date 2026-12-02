import { Schema, model, models, type InferSchemaType, type Model, Types } from 'mongoose';

/** Every attempted customer notification, so staff can see what was (or was not) sent. */
const NotificationSchema = new Schema(
  {
    channel: { type: String, enum: ['email', 'whatsapp'], required: true },
    template: { type: String, required: true },
    to: { type: String, required: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['sent', 'failed', 'skipped'], required: true },
    detail: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
NotificationSchema.index({ createdAt: -1 });
// Sending caps (integrations/notifications/limits.ts): per channel and per recipient, recent first.
NotificationSchema.index({ channel: 1, status: 1, createdAt: -1 });
NotificationSchema.index({ channel: 1, to: 1, createdAt: -1 });
NotificationSchema.index({ template: 1, createdAt: -1 });
export type NotificationDoc = InferSchemaType<typeof NotificationSchema> & { _id: Types.ObjectId };
export const Notification: Model<NotificationDoc> =
  (models.Notification as Model<NotificationDoc>) || model<NotificationDoc>('Notification', NotificationSchema);

const NewsletterSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    lang: { type: String, enum: ['ar', 'en'], default: 'ar' },
    active: { type: Boolean, default: true },
    /** Double opt-in: SHA-256 of the confirmation token while the address is not yet confirmed. */
    confirmTokenHash: { type: String, select: false },
    confirmedAt: { type: Date },
  },
  { timestamps: true },
);
NewsletterSchema.index({ confirmTokenHash: 1 }, { sparse: true });
export type NewsletterDoc = InferSchemaType<typeof NewsletterSchema> & { _id: Types.ObjectId };
export const NewsletterSubscription: Model<NewsletterDoc> =
  (models.NewsletterSubscription as Model<NewsletterDoc>) || model<NewsletterDoc>('NewsletterSubscription', NewsletterSchema);

/** Where a review came from: written on the site by a customer with a delivered order, or a real customer
 * review the store received elsewhere (WhatsApp, Instagram…) and staff entered with its source shown. */
export const REVIEW_SOURCES = ['customer', 'whatsapp', 'instagram', 'tiktok', 'facebook', 'snapchat', 'email', 'phone', 'store', 'other'] as const;

/** Site reviews may only be written by customers with a delivered order for the product (Q19). */
const ReviewSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    /** The customer's user id for site reviews; for staff-entered reviews a unique reviewer key (not a user). */
    customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Delivered order behind a site review (shown as "verified purchase"); none for staff-entered reviews. */
    order: { type: Schema.Types.ObjectId, ref: 'Order', required: [function (this: { source?: string }) { return !this.source || this.source === 'customer'; }, 'Order is required'] },
    source: { type: String, enum: REVIEW_SOURCES, default: 'customer' },
    /** Staff-entered reviews: who entered it, and a screenshot of the original message (staff only, never public). */
    addedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    evidenceUrl: { type: String, default: '', maxlength: 2000 },
    rating: { type: Number, required: true, min: 1, max: 5 },
    title: { type: String, default: '', maxlength: 120 },
    body: { type: String, default: '', maxlength: 2000 },
    lang: { type: String, enum: ['ar', 'en'], default: 'ar' },
    displayName: { type: String, default: '', maxlength: 60 },
    /** pending → approved | rejected; approved ↔ hidden (unpublished by staff). Only "approved" is public. */
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'hidden'], default: 'pending', index: true },
    /** Customer photos (uploaded through the media pipeline, owner-checked, max 3). Shown once approved. */
    images: { type: [new Schema({ url: { type: String, required: true }, mediaId: { type: Schema.Types.ObjectId, ref: 'MediaAsset' } }, { _id: false })], default: [] },
    editedAt: { type: Date },
    moderatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    moderatedAt: { type: Date },
    moderationNote: { type: String, default: '', maxlength: 300 },
    /** Reports from signed-in customers (one per customer). */
    reports: { type: [new Schema({ user: { type: Schema.Types.ObjectId, ref: 'User' }, reason: { type: String, maxlength: 300, default: '' }, at: { type: Date, default: () => new Date() } }, { _id: false })], default: [] },
    reportCount: { type: Number, default: 0, index: true },
  },
  { timestamps: true },
);
ReviewSchema.index({ product: 1, customer: 1 }, { unique: true });
ReviewSchema.index({ product: 1, status: 1, createdAt: -1 });
export type ReviewDoc = InferSchemaType<typeof ReviewSchema> & { _id: Types.ObjectId };
export const Review: Model<ReviewDoc> = (models.Review as Model<ReviewDoc>) || model<ReviewDoc>('Review', ReviewSchema);

const AuditLogSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    userName: { type: String, default: '' },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: String, default: '' },
    summary: { type: String, default: '' },
    ip: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ entity: 1, entityId: 1 });
export type AuditLogDoc = InferSchemaType<typeof AuditLogSchema> & { _id: Types.ObjectId };
export const AuditLog: Model<AuditLogDoc> = (models.AuditLog as Model<AuditLogDoc>) || model<AuditLogDoc>('AuditLog', AuditLogSchema);

const CounterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } });
export const Counter = (models.Counter as Model<{ _id: string; seq: number }>) || model<{ _id: string; seq: number }>('Counter', CounterSchema);

export async function nextSequence(name: string): Promise<number> {
  const doc = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, new: true }).lean();
  return doc!.seq;
}
