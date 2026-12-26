// Use the same evaluator inventory as support, including after a role change.
export function individualAccount(id) {
  const ids = process.env.SUPPORT_SHARED_USER_IDS?.toLowerCase().split(",").map(value => value.trim());
  return ids?.every(value => /^[a-f0-9]{24}$/.test(value)) && !ids.includes(String(id));
}

export function requireIndividual(req, res, next) {
  if (!individualAccount(req.auth.userId)) return res.sendStatus(403);
  next();
}
