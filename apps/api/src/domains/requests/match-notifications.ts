import type { ClientSession } from "mongoose";
import type { NotificationEvent } from "../notifications/contract.js";
import { formatCairoDate } from "../notifications/student-notifications.js";
import { notifications } from "../notifications/service.js";

const marketplacePath = "/requests";

export type MarketplaceMatchNotificationType =
  | "requests.marketplace-match-proposed"
  | "requests.marketplace-match-declined"
  | "requests.marketplace-match-expired"
  | "requests.marketplace-match-invalidated"
  | "requests.marketplace-match-executed";

function baseEvent(input: {
  matchId: string;
  recipientUserId: string;
  type: MarketplaceMatchNotificationType;
  title: string;
  body: string;
  occurredAt: Date;
  suffix: string;
}): NotificationEvent {
  return {
    eventId: `requests:marketplace:${input.matchId}:${input.suffix}:${input.recipientUserId}`,
    recipientUserId: input.recipientUserId,
    type: input.type,
    title: input.title,
    body: input.body,
    occurredAt: input.occurredAt.toISOString(),
    actionUrl: marketplacePath,
    source: { area: "requests", entityId: input.matchId },
  };
}

export function marketplaceMatchProposedNotifications(input: {
  matchId: string;
  matchType: "direct" | "circular";
  participantUserIds: readonly string[];
  expiresAt: Date;
  occurredAt: Date;
}): NotificationEvent[] {
  const kind = input.matchType === "direct" ? "direct mutual" : "three-student circular";
  const expiry = formatCairoDate(input.expiresAt);
  return input.participantUserIds.map((recipientUserId) =>
    baseEvent({
      matchId: input.matchId,
      recipientUserId,
      type: "requests.marketplace-match-proposed",
      title: "Compatible schedule swap found",
      body: `The Smart Schedule Swap Marketplace found a ${kind} exchange that matches your open preference. Confirm or decline before ${expiry} (Cairo time). Other participants stay anonymous.`,
      occurredAt: input.occurredAt,
      suffix: "proposed",
    }),
  );
}

export function marketplaceMatchDeclinedNotifications(input: {
  matchId: string;
  participantUserIds: readonly string[];
  declinedByUserId: string;
  occurredAt: Date;
}): NotificationEvent[] {
  return input.participantUserIds.map((recipientUserId) =>
    baseEvent({
      matchId: input.matchId,
      recipientUserId,
      type: "requests.marketplace-match-declined",
      title: "Marketplace swap declined",
      body:
        recipientUserId === input.declinedByUserId
          ? "You declined this marketplace exchange. Your open swap preference remains available for other compatible matches."
          : "Another participant declined this marketplace exchange. Your open swap preference remains available for other compatible matches.",
      occurredAt: input.occurredAt,
      suffix: "declined",
    }),
  );
}

export function marketplaceMatchExpiredNotifications(input: {
  matchId: string;
  participantUserIds: readonly string[];
  occurredAt: Date;
}): NotificationEvent[] {
  return input.participantUserIds.map((recipientUserId) =>
    baseEvent({
      matchId: input.matchId,
      recipientUserId,
      type: "requests.marketplace-match-expired",
      title: "Marketplace swap expired",
      body: "This marketplace exchange expired before every participant confirmed. Your open swap preference remains available for other compatible matches.",
      occurredAt: input.occurredAt,
      suffix: "expired",
    }),
  );
}

export function marketplaceMatchInvalidatedNotifications(input: {
  matchId: string;
  participantUserIds: readonly string[];
  reason: string;
  occurredAt: Date;
}): NotificationEvent[] {
  return input.participantUserIds.map((recipientUserId) =>
    baseEvent({
      matchId: input.matchId,
      recipientUserId,
      type: "requests.marketplace-match-invalidated",
      title: "Marketplace swap no longer valid",
      body: `${input.reason} Your open preference may still be matched with other eligible students if it remains open.`,
      occurredAt: input.occurredAt,
      suffix: "invalidated",
    }),
  );
}

export function marketplaceMatchExecutedNotifications(input: {
  matchId: string;
  participants: readonly {
    userId: string;
    previousGroup: string;
    newGroup: string;
  }[];
  matchType: "direct" | "circular";
  occurredAt: Date;
}): NotificationEvent[] {
  const kind = input.matchType === "direct" ? "direct" : "circular";
  return input.participants.map((participant) =>
    baseEvent({
      matchId: input.matchId,
      recipientUserId: participant.userId,
      type: "requests.marketplace-match-executed",
      title: "Marketplace schedule swap completed",
      body: `Your ${kind} marketplace exchange finished. You moved from group ${participant.previousGroup} to group ${participant.newGroup}. Your lecture, tutorial and lab slots were exchanged; registered courses did not change.`,
      occurredAt: input.occurredAt,
      suffix: "executed",
    }),
  );
}

/** Publishes sequentially inside the caller's transaction. */
export async function publishMarketplaceNotifications(
  events: readonly NotificationEvent[],
  session: ClientSession,
) {
  for (const event of events) await notifications.publish(event, { session });
}
