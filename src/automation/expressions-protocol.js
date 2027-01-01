import {z} from 'zod'
const id=z.string().min(1).max(128)
const weight=z.number().min(0).max(1)
const durationMs=z.number().int().min(0).max(2000).default(600)
const weights=z.record(z.string().max(64),weight)
const expr=z.strictObject({id,name_zh:z.string().max(80),name_en:z.string().max(120),
  category:z.string().max(32),intensity:weight,channels:z.number().int().nonnegative(),
  zero_placeholders:z.array(z.string().max(80)).max(16)})
export const commands={
  humanoit_list_expressions:{
    description:'List Morph expression presets (490: basic/micro/asymmetric/compound/viseme/reaction/milestone/weird/dynamic/state) by category or search text. Returns ids for humanoit_set_expression. Requires control.',
    inputSchema:z.strictObject({category:z.enum(['basic','micro','asymmetric','compound','viseme','reaction','milestone','weird','dynamic','state']).optional(),
      query:z.string().max(100).optional(),offset:z.number().int().nonnegative().default(0),
      limit:z.number().int().min(1).max(200).default(50)}),
    outputSchema:z.strictObject({total:z.number().int().nonnegative(),offset:z.number().int().nonnegative(),
      expressions:z.array(expr).max(200)}),readOnly:true},
  humanoit_set_expression:{
    description:'Apply one Morph expression preset by id with intensity scale and smooth tween transition (easeInOut, interruptible). Dynamic presets play their keyframes. Requires control.',
    inputSchema:z.strictObject({id,intensity:weight.default(1),durationMs}),
    outputSchema:z.strictObject({applied:id,weights})},
  humanoit_blend_expressions:{
    description:'Blend expression layers UE5-style in order: additive/replace(lerp)/override/multiply/max, each layer weight 0-1, composed weights clamped 0-1, tweened to result. Requires control.',
    inputSchema:z.strictObject({layers:z.array(z.strictObject({id,weight:weight.default(1),
      mode:z.enum(['additive','replace','override','multiply','max']).default('additive'),
      enabled:z.boolean().default(true)})).min(1).max(16),durationMs}),
    outputSchema:z.strictObject({weights})},
  humanoit_expression_sequence:{
    description:'Play expression sequence A/B: a-b (transition to B and stay), a-b-keep (hold B keepMs, optional return to A), a-b-a-b (loop, loops 0=infinite until reset/stop via humanoit_reset_expression). Tween duration shared. Requires control.',
    inputSchema:z.strictObject({a:id,b:id,mode:z.enum(['a-b','a-b-keep','a-b-a-b']),
      durationMs,keepMs:z.number().int().min(0).max(10000).default(1500),
      keepReturn:z.boolean().default(false),loops:z.number().int().min(0).max(99).default(3)}),
    outputSchema:z.strictObject({started:z.literal(true),mode:z.string().max(16),a:id,b:id})},
  humanoit_get_expression:{
    description:'Read current Morph expression channel weights and sequence state. Requires control.',
    inputSchema:z.strictObject({}),
    outputSchema:z.strictObject({weights,selected:id.nullable(),
      sequence:z.strictObject({state:z.string().max(32),mode:z.string().max(32),phase:z.string().max(64),cycle:z.number().int().nonnegative()})}),
    readOnly:true},
  humanoit_reset_expression:{
    description:'Tween Morph expression back to neutral and stop any sequence. Requires control.',
    inputSchema:z.strictObject({durationMs}),
    outputSchema:z.strictObject({weights})}
}
