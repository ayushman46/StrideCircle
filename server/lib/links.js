/**
 * Ends a link. The brand's account id stays on an 'unlinked' record when `keepIdentity` is set, or when it is
 * the only way back into the account: there are no passwords, so without it the runner would be locked out.
 */
export const endLink = async (store, connection, { keepIdentity }) => {
  const { id, userId, provider, providerUserId } = connection
  await store.unlinkConnection(userId, id)
  if (keepIdentity) return
  const ways = () => store.listConnections(userId, { includeUnlinked: true })
  if ((await ways()).every((item) => item.id === id)) return
  await store.deleteConnection(userId, id)
  if ((await ways()).length || !(await store.getUser(userId))) return
  // The other way back was removed at the same moment, so this one has to stay after all.
  const restored = await store.upsertConnection({ userId, provider, providerUserId, tokens: '', meta: {} })
  await store.unlinkConnection(userId, restored.id)
}
