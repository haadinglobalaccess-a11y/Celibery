import { Schema, model, models, type InferSchemaType, type Model, type Types } from 'mongoose';

/**
 * AI Store Manager (modules/ai). Provider API keys are NOT here: they live encrypted in the
 * integration store (IntegrationCredential, providers "gemini" / "openai").
 */

/** One document (key "ai"): on/off, provider choice, limits, and the providers' last known health. */
const ProviderHealthSchema = new Schema(
  {
    lastOkAt: { type: Date },
    lastErrorAt: { type: Date },
    lastErrorKind: { type: String, default: '' },
    lastError: { type: String, default: '', maxlength: 300 },
  },
  { _id: false },
);
const AiConfigSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'ai' },
    enabled: { type: Boolean, default: false },
    primary: { type: String, enum: ['gemini', 'openai'], default: 'gemini' },
    /** Empty = no fallback. */
    fallback: { type: String, enum: ['', 'gemini', 'openai'], default: '' },
    /** Requests per staff member per day (0 = no limit). */
    dailyLimitPerUser: { type: Number, default: 200, min: 0, max: 10_000 },
    health: {
      gemini: { type: ProviderHealthSchema, default: () => ({}) },
      openai: { type: ProviderHealthSchema, default: () => ({}) },
    },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true },
);
export type AiConfigDoc = InferSchemaType<typeof AiConfigSchema> & { _id: Types.ObjectId };
export const AiConfig: Model<AiConfigDoc> = (models.AiConfig as Model<AiConfigDoc>) || model<AiConfigDoc>('AiConfig', AiConfigSchema);

/**
 * A conversation belongs to one staff member and is only ever returned to them. Messages keep the
 * text shown, the structured report blocks (charts, KPIs, tables) and any proposed actions.
 * Tool results sent to the provider are not stored (they are recomputed from live data).
 */
const AiMessageSchema = new Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    text: { type: String, default: '', maxlength: 20_000 },
    blocks: { type: Schema.Types.Mixed, default: [] },
    actions: { type: [Schema.Types.ObjectId], default: [] },
    /** Tools the answer used, with their arguments (lets follow-ups like "compare it with last month" refer back). */
    toolTrace: { type: [String], default: [] },
    provider: { type: String, default: '' },
    error: { type: String, default: '' },
    at: { type: Date, default: () => new Date() },
  },
  { _id: true },
);
const AiConversationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, default: '', maxlength: 120 },
    messages: { type: [AiMessageSchema], default: [] },
  },
  { timestamps: true },
);
AiConversationSchema.index({ user: 1, updatedAt: -1 });
AiConversationSchema.index({ user: 1, title: 'text' }, { default_language: 'none' });
export type AiConversationDoc = InferSchemaType<typeof AiConversationSchema> & { _id: Types.ObjectId };
export const AiConversation: Model<AiConversationDoc> = (models.AiConversation as Model<AiConversationDoc>) || model<AiConversationDoc>('AiConversation', AiConversationSchema);

/**
 * An action the AI proposed (price change, stock update, order status…). Nothing is executed until
 * the same staff member confirms it, and the tool's permission is checked again at that moment.
 * Unconfirmed proposals expire (TTL).
 */
export const AI_ACTION_TTL_MINUTES = 15;
const AiPendingActionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    conversation: { type: Schema.Types.ObjectId, ref: 'AiConversation' },
    tool: { type: String, required: true },
    /** Arguments after validation (never the raw model output). */
    args: { type: Schema.Types.Mixed, required: true },
    /** What will happen, in plain words (shown on the confirmation card). */
    summary: { type: String, required: true, maxlength: 500 },
    risk: { type: String, enum: ['write', 'high'], required: true },
    status: { type: String, enum: ['pending', 'executing', 'done', 'cancelled', 'failed'], default: 'pending' },
    result: { type: String, default: '', maxlength: 500 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
AiPendingActionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 }); // removed an hour after expiry
export type AiPendingActionDoc = InferSchemaType<typeof AiPendingActionSchema> & { _id: Types.ObjectId };
export const AiPendingAction: Model<AiPendingActionDoc> = (models.AiPendingAction as Model<AiPendingActionDoc>) || model<AiPendingActionDoc>('AiPendingAction', AiPendingActionSchema);

/** Usage per day and provider (requests, errors, tokens) for the AI control centre. */
const AiUsageSchema = new Schema(
  {
    day: { type: String, required: true }, // YYYY-MM-DD (Riyadh)
    provider: { type: String, required: true },
    requests: { type: Number, default: 0 },
    errors: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    toolCalls: { type: Number, default: 0 },
  },
  { timestamps: true },
);
AiUsageSchema.index({ day: 1, provider: 1 }, { unique: true });
export const AiUsage = models.AiUsage || model('AiUsage', AiUsageSchema);

/** Per staff member and day: how many AI requests were made (daily limit). */
const AiUserDaySchema = new Schema({ user: { type: Schema.Types.ObjectId, required: true }, day: { type: String, required: true }, count: { type: Number, default: 0 } });
AiUserDaySchema.index({ user: 1, day: 1 }, { unique: true });
export const AiUserDay = models.AiUserDay || model('AiUserDay', AiUserDaySchema);
