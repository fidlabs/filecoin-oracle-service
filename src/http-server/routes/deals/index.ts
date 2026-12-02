import { FastifyPluginOptions } from "fastify";
import {
  getCountOfCompletedDealsFromDb,
  getDealAllocationIdsByOnChainIdFromDb,
  getDealByOnChainIdFromDb,
  getDealClaimsByOnChainIdFromDb,
  getDealScoreByOnChainDealIdFromDb,
  getPaginatedDealsByStateFromDb,
} from "../../../services/db/db-service";
import { getLatestSectorHealthCheckFromDb } from "../../../services/db/sector-health.db";
import { AppError } from "../../utils/response-formatter-plugin/types";
import { SectorStatus } from "../../../../prisma/generated/client";
import { DealState } from "../../../utils/types";
import { FastifyTypedInstance } from "../../server";
import { normalizePagination } from "../../utils/pagination";
import {
  GetDealByIdRequestSchema,
  GetFilteredDealsQuerySchema,
} from "./schema";

export function dealRoutes(
  fastify: FastifyTypedInstance,
  options: FastifyPluginOptions,
  done: (err?: Error) => void,
) {
  fastify.get(
    "/total-done",
    {
      schema: {
        description: "Get the total number of completed deals",
      },
    },
    async (_, replay) => {
      const totalCompletedDeals = await getCountOfCompletedDealsFromDb();

      return replay.success({ totalCompletedDeals });
    },
  );

  fastify.get(
    "/",
    {
      schema: {
        description:
          "Get a paginated list of deals, optionally filtered by state. Supported states: None, Proposed, Accepted, Active, Finalized, Rejected, Expired, Terminated.",
        querystring: GetFilteredDealsQuerySchema,
      },
    },
    async (request, reply) => {
      const { state } = request.query;

      const pagination = normalizePagination(request.query);

      const { filteredDeals, totalDeals } =
        await getPaginatedDealsByStateFromDb({
          state: state as DealState,
          page: pagination.page,
          limit: pagination.limit,
        });

      return reply.success({
        items: filteredDeals,
        total: totalDeals,
        page: pagination.page,
        limit: pagination.limit,
      });
    },
  );

  fastify.get(
    "/:onChainDealId/allocations",
    {
      preParsing: async (request) => {
        const { onChainDealId } = request.params as {
          onChainDealId: string;
        };

        if (!/^\d+$/.test(onChainDealId)) {
          throw new Error("Invalid onChainDealId format");
        }
      },
      schema: {
        description: "Get DataCap allocation IDs by on-chain deal ID",
        params: GetDealByIdRequestSchema,
      },
    },
    async (request, reply) => {
      const { onChainDealId } = request.params;

      const allocationIds = await getDealAllocationIdsByOnChainIdFromDb(
        BigInt(onChainDealId),
      );

      return reply.success({ count: allocationIds.length, allocationIds });
    },
  );

  fastify.get(
    "/:onChainDealId/claims",
    {
      preParsing: async (request) => {
        const { onChainDealId } = request.params as {
          onChainDealId: string;
        };

        if (!/^\d+$/.test(onChainDealId)) {
          throw new Error("Invalid onChainDealId format");
        }
      },
      schema: {
        description: "Get DataCap claims by on-chain deal ID",
        params: GetDealByIdRequestSchema,
      },
    },
    async (request, reply) => {
      const { onChainDealId } = request.params;

      const claims = await getDealClaimsByOnChainIdFromDb(
        BigInt(onChainDealId),
      );

      return reply.success({ count: claims.length, claims });
    },
  );

  fastify.get(
    "/:onChainDealId",
    {
      preParsing: async (request) => {
        const { onChainDealId } = request.params as {
          onChainDealId: string;
        };

        if (!/^\d+$/.test(onChainDealId)) {
          throw new Error("Invalid onChainDealId format");
        }
      },
      schema: {
        description: "Get deal details by on-chain deal ID",
        params: GetDealByIdRequestSchema,
      },
    },
    async (request, reply) => {
      const { onChainDealId } = request.params;

      const deal = await getDealByOnChainIdFromDb(BigInt(onChainDealId));

      return reply.success(deal);
    },
  );

  fastify.get(
    "/:onChainDealId/score",
    {
      preParsing: async (request) => {
        const { onChainDealId } = request.params as {
          onChainDealId: string;
        };

        if (!/^\d+$/.test(onChainDealId)) {
          throw new Error("Invalid onChainDealId format");
        }
      },
      schema: {
        description: "Get deal score by on-chain deal ID",
        params: GetDealByIdRequestSchema,
      },
    },
    async (request, reply) => {
      const { onChainDealId } = request.params;

      const dealScore = await getDealScoreByOnChainDealIdFromDb(
        BigInt(onChainDealId),
      );

      return reply.success(dealScore);
    },
  );

  fastify.get(
    "/:onChainDealId/sector-health",
    {
      preParsing: async (request) => {
        const { onChainDealId } = request.params as {
          onChainDealId: string;
        };

        if (!/^\d+$/.test(onChainDealId)) {
          throw new Error("Invalid onChainDealId format");
        }
      },
      schema: {
        description:
          "Get the latest sector health check of a deal with the status it observed for each sector",
        params: GetDealByIdRequestSchema,
      },
    },
    async (request, reply) => {
      const { onChainDealId } = request.params;

      const check = await getLatestSectorHealthCheckFromDb(
        BigInt(onChainDealId),
      );

      if (!check) {
        throw new AppError(
          `No sector health check found for deal ${onChainDealId}`,
          "NOT_FOUND",
          404,
        );
      }

      const { observations, ...rest } = check;

      const statusCounts = { faulty: 0, dead: 0 };
      for (const { observedStatus } of observations) {
        if (observedStatus === SectorStatus.Faulty) statusCounts.faulty++;
        else if (observedStatus === SectorStatus.Dead) statusCounts.dead++;
      }

      return reply.success({
        ...rest,
        statusCounts,
        sectors: observations.map((observation) => ({
          sectorNumber: observation.sector.sectorNumber,
          status: observation.observedStatus,
          error: observation.error,
        })),
      });
    },
  );

  done();
}
