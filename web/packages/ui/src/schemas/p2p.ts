import * as v from 'valibot'

export const LocalP2PPeerSchema = v.object({
	id: v.string(),
	device_name: v.optional(v.string()),
	connected_at: v.string(),
	connection_type: v.fallback(
		v.picklist(['direct', 'relay', 'unknown']),
		'unknown',
	),
})

export const LocalP2PStatusSchema = v.object({
	enabled: v.boolean(),
	auth_code: v.optional(v.string()),
	pair_url: v.optional(v.string()),
	signaling_url: v.optional(v.string()),
	signaling_connected: v.optional(v.boolean(), false),
	push_enabled: v.optional(v.boolean(), false),
	push_subscriptions: v.optional(v.number(), 0),
	created_at: v.optional(v.string()),
	rotated_at: v.optional(v.string()),
	peers: v.optional(v.array(LocalP2PPeerSchema), []),
})

export const LocalP2PRotateResultSchema = v.object({
	auth_code: v.string(),
	pair_url: v.string(),
	rotated_at: v.string(),
	disconnected_peers: v.number(),
})

export type LocalP2PPeer = v.InferOutput<typeof LocalP2PPeerSchema>
export type LocalP2PStatus = v.InferOutput<typeof LocalP2PStatusSchema>
export type LocalP2PRotateResult = v.InferOutput<
	typeof LocalP2PRotateResultSchema
>
