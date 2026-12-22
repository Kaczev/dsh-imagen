import { z } from 'zod';

const text = z.string().min(1);
const output = z.enum(['image', 'video']);
const upstreamId = text.max(512).refine(value => !/[\x00-\x1f\x7f]/.test(value) && !['', '.', '..'].includes(value.trim()));
const baseUrl = text.refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
});

// Zod objects project only the listed fields. Never persist generation inputs,
// credentials, or the full model configuration, even in nested objects.
const checkpoint = z.object({
  sid: text,
  selection: z.object({
    kind: z.literal('api').default('api'),
    modelId: text, connectionId: text, url: baseUrl,
    protocol: z.enum(['grok-video', 'grok-image']),
    capabilities: z.object({
      async: z.boolean().optional(), outputTypes: z.array(output).optional(),
      maxCount: z.number().int().positive().optional(),
    }).optional(),
  }),
  spec: z.object({type: output, count: z.number().int().positive()}),
  requestId: upstreamId.optional(),
});

export async function openCheckpoints(ctx) {
  const domain = await ctx.storageDomain.open({
    name: 'imagen_checkpoints', version: 1, tables: {jobs: {valueSchema: checkpoint}},
  });
  const jobs = domain.table('jobs');
  // Only interrupted tasks are eligible. New tasks already have a live owner.
  const pending = new Map(jobs.entries());
  const creating = new Set();
  let closed = false;

  return {
    async begin(sid, id, selection, spec) {
      if (closed) throw Error('Imagen checkpoints are closed.');
      if (creating.has(id) || jobs.get(id)) throw Error('Imagen task ID already in use.');
      // The Host validates when opening, not on put. Project before writing.
      const type = selection.protocol === 'grok-video' ? 'video' : 'image';
      if (spec.type !== undefined && spec.type !== type) throw Error('Wrong output type for Imagen checkpoint.');
      const row = checkpoint.parse({sid, selection, spec:{type, count:spec.count ?? 1}});
      creating.add(id);
      try { await jobs.put(id, row); }
      finally { creating.delete(id); }
    },

    async submitted(id, requestId) {
      if (closed) return;
      upstreamId.parse(requestId);
      // update runs on the domain's write queue. A late reply cannot recreate
      // a checkpoint that cancellation has already removed.
      try {
        await jobs.update(id, row => {
          if (row.requestId && row.requestId !== requestId) throw Error('Imagen request ID changed.');
          return {...row, requestId};
        });
      } catch (error) {
        if (error.code !== 'missing-key') throw error;
      }
    },

    release(id) {
      if (closed) return;
      const row = jobs.get(id);
      if (row) pending.set(id, row);
    },

    async finish(id) {
      if (closed) return;
      pending.delete(id);
      await jobs.delete(id);
    },

    // The callback schedules a lookup, or reports unknown status when no ID
    // was acknowledged. It must never submit. Returning false or throwing
    // releases the claim for another resume; terminal tasks call finish.
    async resume(sid, callback) {
      let failure;
      for (const [id, row] of [...pending]) {
        if (closed) break;
        if (row?.sid !== sid || pending.get(id) !== row) continue;
        pending.set(id, null);
        let accepted = false;
        try {
          const {selection, spec, requestId} = structuredClone(row);
          selection.name = selection.modelId;
          accepted = await callback(id, selection, spec, requestId) !== false;
        } catch (error) { failure ??= error; }
        if (accepted) pending.delete(id);
        else if (pending.has(id)) pending.set(id, row);
      }
      if (failure) throw failure;
    },

    close() {
      closed = true;
      pending.clear();
      return domain.close();
    },
  };
}
