type RpcClient = { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> };

/**
 * True when the caller may still spend the organisation's paid services:
 * an active profile in an active organisation, or an active platform administrator.
 * A token stays valid after a suspension, so paid routes ask the database, not the token.
 */
export async function isActiveAccount(client: RpcClient): Promise<boolean> {
  const company = await client.rpc("my_company_id");
  if (!company.error && typeof company.data === "string" && company.data.length > 0) return true;
  const admin = await client.rpc("is_platform_admin");
  return !admin.error && admin.data === true;
}
