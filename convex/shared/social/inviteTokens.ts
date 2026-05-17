type SignedGroupInviteTokenPayload = {
  version: 1;
  kind: "social_group_invite";
  tokenId: string;
  groupId: string;
  membershipId: string;
  userId: string;
  inviterId: string;
  issuedAt: number;
  expiresAt: number;
};

function getInviteTokenSecret(): string {
  const secret = process.env.SOCIAL_INVITE_TOKEN_SECRET?.trim();
  if (!secret) {
    throw new Error("SOCIAL_INVITE_TOKEN_SECRET environment variable is required for group invites");
  }

  return secret;
}

function isSignedGroupInviteTokenPayload(value: unknown): value is SignedGroupInviteTokenPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const payload = value as Record<string, unknown>;

  return (
    payload.version === 1 &&
    payload.kind === "social_group_invite" &&
    typeof payload.tokenId === "string" &&
    typeof payload.groupId === "string" &&
    typeof payload.membershipId === "string" &&
    typeof payload.userId === "string" &&
    typeof payload.inviterId === "string" &&
    typeof payload.issuedAt === "number" &&
    typeof payload.expiresAt === "number"
  );
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function serializePayload(payload: SignedGroupInviteTokenPayload): string {
  return encodeURIComponent(JSON.stringify(payload));
}

function deserializePayload(serializedPayload: string): SignedGroupInviteTokenPayload | null {
  try {
    const decoded = decodeURIComponent(serializedPayload);
    const parsed = JSON.parse(decoded) as unknown;
    return isSignedGroupInviteTokenPayload(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function createSignedGroupInviteToken(
  payload: SignedGroupInviteTokenPayload,
): Promise<string> {
  const serializedPayload = serializePayload(payload);
  const signature = await sha256Hex(`${getInviteTokenSecret()}:${serializedPayload}`);
  return `${serializedPayload}~${signature}`;
}

export async function verifySignedGroupInviteToken(
  token: string,
): Promise<SignedGroupInviteTokenPayload | null> {
  const separatorIndex = token.lastIndexOf("~");
  if (separatorIndex <= 0) {
    return null;
  }

  const serializedPayload = token.slice(0, separatorIndex);
  const expectedSignature = token.slice(separatorIndex + 1);
  const payload = deserializePayload(serializedPayload);
  if (!payload) {
    return null;
  }

  const actualSignature = await sha256Hex(`${getInviteTokenSecret()}:${serializedPayload}`);
  if (actualSignature !== expectedSignature) {
    return null;
  }

  return payload;
}
