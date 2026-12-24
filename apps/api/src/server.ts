import { startAdvisingDeadlineReminderWorker } from "./domains/notifications/deadline-reminders.js";
import { createApp } from "./app.js";
import { connectDatabase } from "./infrastructure/database.js";
import { createAuth } from "./infrastructure/auth.js";
import { Course } from "./domains/courses/model.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./domains/finance/model.js";
import { Notification } from "./domains/notifications/model.js";
import { InsightAnalysisCache, TermStudentRecommendation } from "./domains/insights/model.js";
import {
  insightsAiService,
  insightsTrendsService,
  startTermRecommendationsWorker,
} from "./domains/insights/service.js";
import { startAdvisorNotificationWorker } from "./domains/accounts/advisor-service.js";
import { initializeScheduleSeatAccounting } from "./domains/offerings/initialize-seat-accounting.js";
import { startProbationWarningWorker } from "./domains/accounts/probation-notification-service.js";
import {
  startMarketplaceMatchExpiryWorker,
  startMarketplaceRematchWorker,
} from "./domains/requests/match-service.js";
import {
  SwapMarketplaceMatch,
  SwapMarketplaceRematchJob,
  SwapMarketplaceScanThrottle,
  SwapMatchReservation,
  SwapMatchSuppression,
} from "./domains/requests/match-model.js";
import { SwapRequest } from "./domains/requests/model.js";

const connection = await connectDatabase();
// Have the payment, installment and notification indexes ready before any settlement transaction.
await Promise.all([
  Course.init(),
  DeferredCharge.init(),
  ExtraHoursRequest.init(),
  UniversityInstallment.init(),
  WalletAccount.init(),
  WalletTransaction.init(),
  Notification.init(),
  InsightAnalysisCache.init(),
  TermStudentRecommendation.init(),
  SwapRequest.init(),
  SwapMarketplaceMatch.init(),
  SwapMatchReservation.init(),
  SwapMatchSuppression.init(),
  SwapMarketplaceRematchJob.init(),
  SwapMarketplaceScanThrottle.init(),
]);
await initializeScheduleSeatAccounting();

startAdvisorNotificationWorker();
startAdvisingDeadlineReminderWorker();
startProbationWarningWorker();
startMarketplaceMatchExpiryWorker();
startMarketplaceRematchWorker();
startTermRecommendationsWorker({
  trends: insightsTrendsService,
  ai: insightsAiService,
});

const port = Number(process.env.PORT ?? 4000);

const server = createApp(createAuth(connection)).listen(port, () => {
  console.log(`Chronos API listening on port ${port}`);
});

// Finish requests in flight before the platform replaces this process. Worker timers are
// unreferenced, and interrupted work is retried from its outbox on the next start.
let stopping = false;
function shutDown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close(() => {
    void connection.close().finally(() => process.exit(0));
  });
  server.closeIdleConnections();
}
process.on("SIGTERM", () => shutDown("SIGTERM"));
process.on("SIGINT", () => shutDown("SIGINT"));
