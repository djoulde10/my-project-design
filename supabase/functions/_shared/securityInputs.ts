export function validateChatMessages(input: unknown): { role: "user" | "assistant"; content: string }[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > 50) throw new Error("Invalid conversation");
  return input.map((message) => {
    if (!message || typeof message !== "object" ||
        (message.role !== "user" && message.role !== "assistant") ||
        typeof message.content !== "string" || !message.content.trim() || message.content.length > 20000) {
      throw new Error("Invalid conversation");
    }
    return { role: message.role, content: message.content };
  });
}

export function isTenantFilePath(path: unknown, companyId: unknown): path is string {
  return typeof path === "string" && typeof companyId === "string" && companyId.length > 0 &&
    path.startsWith(`${companyId}/`) && path.split("/").every(part => part.length > 0 && part !== "." && part !== "..") &&
    !/[\\%\u0000-\u001f]/.test(path);
}