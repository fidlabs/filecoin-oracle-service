import {
  FastifyInstance,
  FastifyPluginOptions,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import { createHash, timingSafeEqual } from "node:crypto";
import { sectorHealthCheckJob } from "../../../jobs/sector/sector-health-check-job";
import { sectorHealthReportJob } from "../../../jobs/sector/sector-health-report-job";
import { SERVICE_CONFIG } from "../../../config/env";
import { trackClaimsTerminatedEarlyJob } from "../../../jobs/datacap/claims-terminated-early-job";
import { dataCapPostingFinishedJob } from "../../../jobs/datacap/datacap-posting-finished-job";
import { refreshDataCapEvidenceStatusJob } from "../../../jobs/datacap/datacap-refresh-evidence-status-job";
import { sectorActivateEvidenceJob } from "../../../jobs/sector/sector-activate-evidence-job";
import { sectorRefreshEvidenceStatusJob } from "../../../jobs/sector/sector-refresh-evidence-status-job";
import { setSliOracleJob } from "../../../jobs/set-sli-job";
import { runSettlementBotJob } from "../../../jobs/settlement-bot-job";
import { syncDealsJob } from "../../../jobs/sync-deal-job";
import { syncSettlementHistoryJob } from "../../../jobs/sync-settlement-history-job";
import { syncUrlFinderSliTargetsJob } from "../../../jobs/sync-url-finder-sli-targets-job";
import { trackTerminateDealJob } from "../../../jobs/terminate-deal-job";
import { AppError } from "../../utils/response-formatter-plugin/types";
import { DebugJob, PostDebugJobRequest } from "./type";

const DEBUG_JOBS: Partial<Record<DebugJob, () => Promise<void>>> = {
  "sync-deals": syncDealsJob,
  "sync-url-finder-sli-targets": syncUrlFinderSliTargetsJob,
  "datacap-posting-finished": dataCapPostingFinishedJob,
  "set-sli": setSliOracleJob,
  "track-terminated-claims": trackClaimsTerminatedEarlyJob,
  "run-settlement": runSettlementBotJob,
  "sync-settlement-history": syncSettlementHistoryJob,
  "refresh-datacap-evidence-status": refreshDataCapEvidenceStatusJob,
  "refresh-sector-evidence-status": sectorRefreshEvidenceStatusJob,
  "check-sector-health": sectorHealthCheckJob,
  "report-sector-health": sectorHealthReportJob,
  "activate-sector-evidence": sectorActivateEvidenceJob,
  "track-terminated-deals": trackTerminateDealJob,
};

const MIN_AUTH_TOKEN_LENGTH = 32;

const sha256 = (value: string) => createHash("sha256").update(value).digest();

export function apiAuthMiddleware(req: FastifyRequest) {
  const AUTH_TOKEN = SERVICE_CONFIG.JOB_TRIGGER_AUTH_TOKEN;

  if (AUTH_TOKEN.length < MIN_AUTH_TOKEN_LENGTH) {
    throw new AppError(
      "Job trigger endpoint is disabled",
      "JOB_TRIGGER_DISABLED",
      503,
    );
  }

  const match = /^Bearer (\S+)$/.exec(req.headers["authorization"] ?? "");

  if (!match) {
    throw new AppError("Unauthorized", "UNAUTHORIZED", 401);
  }

  // Compare hashes so both buffers have equal length for timingSafeEqual.
  if (!timingSafeEqual(sha256(match[1]), sha256(AUTH_TOKEN))) {
    throw new AppError("Forbidden", "FORBIDDEN", 403);
  }
}

export function debugRoutes(
  fastify: FastifyInstance,
  options: FastifyPluginOptions,
  done: (err?: Error) => void,
) {
  fastify.post(
    "/trigger-job",
    {
      schema: {
        hide: true,
      },
      preValidation: async (req: PostDebugJobRequest) => {
        apiAuthMiddleware(req);
      },
    },
    async (req: PostDebugJobRequest, replay: FastifyReply) => {
      const { job } = req.query;

      req.log.info({ job }, "Received request to trigger job");

      const runJob = Object.hasOwn(DEBUG_JOBS, job)
        ? DEBUG_JOBS[job]
        : undefined;

      if (!runJob) {
        throw new AppError("Invalid job type", "INVALID_JOB_TYPE", 400);
      }

      // Run in background
      runJob().catch((error) => {
        req.log.error({ err: error, job }, "Triggered job failed");
      });

      replay.success(
        { status: "triggered", message: `Job '${job}' has been triggered` },
        202,
      );
    },
  );

  done();
}
