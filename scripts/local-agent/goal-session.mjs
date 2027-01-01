// Private adapter orchestration. Not an MCP tool; snapshots are attested by the
// controller from its own joined page, never supplied by chat or the model.
export function createGoalSession({ room, readSnapshot, createControl, consumeResume, readAck, writeAck, sendChat, now = Date.now }) {
  let control, self, binding;
  const seen = new Set(), pending = new Map(), resumeOutbox = new Map();
  const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
  async function fresh() {
    const snapshot = await readSnapshot();
    if (!snapshot?.ready || snapshot.room !== room || snapshot.connection !== 'connected' || !validId(snapshot.self) || snapshot.social?.self !== snapshot.self)
      throw Error('A connected, matching shared-world social identity is required.');
    if (self && snapshot.self !== self) throw Error('Local player identity changed; stop and review before accepting controls.');
    if (!control) {
      const next = createControl(snapshot.self);
      next.recover();
      const policy = next.status().binding, intents = next.pendingResumeIntents();
      // Publish initialization only after every recoverable private read succeeds.
      self = snapshot.self; control = next; binding = policy;
      for (const intent of intents) resumeOutbox.set(intent.sourceMessageId, intent);
    }
    return snapshot;
  }
  function remember(id) {
    seen.add(id);
    if (seen.size > 512) seen.delete(seen.values().next().value);
  }
  function queueAck(id, target, action, ack, resume) {
    const previous = readAck(id);
    if (!ack || previous && previous.status !== 'blocked') return;
    let text = ack.outcome === 'applied' ? `Applied ${action} request.` : ack.outcome === 'previously-applied'
      ? `Previously applied ${action} request; ${ack.currentMatches ? 'replay did not change the goal' : 'the goal was subsequently changed'}.`
      : ack.outcome === 'recovered' ? 'Recovered the prior resume request.' : `Goal request ${ack.outcome}: ${ack.reason}.`;
    if (resume) text += !resume.currentEnabled ? ' Scheduler is disabled; no model started.' : resume.status === 'held' || resume.currentHold ? ' Scheduler remains held for local review; no model started.' : ' Older holds acknowledged; no model started by this request.';
    pending.set(id, { target, text: text.slice(0, 240) });
  }
  async function consume(intent) {
    // No goal lock is held when taking campaign -> goal locks.
    const result = await consumeResume(intent);
    if (result.status === 'blocked') return result;
    if (!['consumed', 'held'].includes(result.status)) throw Error('Resume consumer returned no durable terminal receipt.');
    control.acknowledgeResumeIntent(intent.sourceMessageId, { caller: 'operator' });
    resumeOutbox.delete(intent.sourceMessageId);
    return result;
  }
  return {
    async status() {
      const snapshot = await fresh();
      return { operatorControl: control.status(), players: snapshot.social.players };
    },
    async bind(operators) {
      const snapshot = await fresh();
      binding = control.bindOperators({ operators, caller: 'operator', snapshot: {
        authenticated: true, room, self, recipient: self, serverAt: now(),
        observedMessageIds: snapshot.social.messages.map(message => message.id),
      } });
      seen.clear(); pending.clear(); resumeOutbox.clear();
      return { operatorControl: control.status(), players: snapshot.social.players };
    },
    async poll() {
      const snapshot = await fresh();
      // Only the live controller's explicit bind endpoint changes this policy.
      // Avoid opening SQLite on every idle presence poll.
      if (!binding?.operators?.length) return;
      const revision = binding.revision;
      // Recover durable applied resumes even after their DM leaves the journal.
      for (const [id, intent] of resumeOutbox) {
        const resume = await consume(intent);
        if (binding?.revision !== revision) return;
        if (resume.status === 'blocked') continue;
        remember(id);
        queueAck(id, intent.operatorPlayerId, 'resume', { outcome: 'recovered' }, resume);
      }
      const messages = snapshot.social.messages.filter(message => message.kind === 'agent-control' && message.channel === 'dm' && message.target === self)
        .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
      for (const message of messages) {
        if (seen.has(message.id) || resumeOutbox.has(message.id)) continue;
        const result = control.apply({ authenticated: true, room, self, recipient: self, message });
        let resume;
        if (result.campaignIntent) {
          resumeOutbox.set(message.id, result.campaignIntent);
          resume = await consume(result.campaignIntent);
          if (resume.status === 'blocked') continue;
        }
        if (binding?.revision !== revision) return; // explicit rebind revoked this inbox during an async resume
        remember(message.id);
        queueAck(message.id, message.sender, message.control?.action, result.ack, resume);
      }
    },
    async drain() {
      let selected;
      for (const [id, message] of pending) {
        const receipt = readAck(id);
        if (receipt && receipt.status !== 'blocked') { pending.delete(id); continue; }
        if (receipt?.status === 'blocked' && now() - receipt.at < 10000) continue;
        selected = [id, message, receipt]; break;
      }
      if (!selected) return null;
      const [id, message, receipt] = selected;
      if (receipt && receipt.status !== 'blocked') { pending.delete(id); return null; }
      if (receipt?.status === 'blocked' && now() - receipt.at < 10000) return null;
      // Durable before any possible Send click. A crash/unknown reply is never
      // automatically resent; a definitely blocked attempt is safe to try later.
      writeAck(id, { status: 'attempted', target: message.target, at: now() });
      let result;
      try { result = await sendChat({ channel: 'dm', ...message }); }
      catch { result = { status: 'unknown' }; }
      if (!['blocked', 'confirmed', 'unknown'].includes(result?.status)) result = { status: 'unknown' };
      writeAck(id, { status: result.status, target: message.target, at: now(), messageId: result.messageId ?? result.message?.id ?? null });
      pending.delete(id);
      if (result.status === 'blocked') pending.set(id, message);
      return { requestId: id, ...result };
    },
  };
}
