export function classifyQuery(input) {
  const value = input.trim();
  if (value === "") return { kind: "empty", value };

  const looksLikeUrl = /^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith("//");
  if (!looksLikeUrl) return { kind: "name", value };

  if (!/^https?:\/\/[^/?#\s]/i.test(value) || /\s/.test(value)) {
    return { kind: "invalid-url", value };
  }

  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return { kind: "url", value };
  } catch {
    // The input can be incomplete while the user is pasting or typing.
  }

  return { kind: "invalid-url", value };
}
