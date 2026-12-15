import type { Types } from 'mongoose';

/** A MongoDB document id as the code passes it around: an ObjectId, or its hex string. */
export type Id = Types.ObjectId | string;
