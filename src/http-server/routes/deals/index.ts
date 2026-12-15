import { FastifyPluginOptions } from "fastify";
import {
  getCountOfCompletedDealsFromDb,
  getDealAllocationIdsByOnChainIdFromDb,
  getDealByOnChainIdFromDb,
  getDealClaimsByOnChainIdFromDb,
  getDealScoreByOnChainDealIdFromDb,
  getPaginatedDealsByStateFromDb,
} from "../../../services/db/db-service";
import {
  getDealPayerFunding,
  getPayersFundingSummary,
} from "../../../services/payer-funding-service";
import { DealState } from "../../../utils/types";
import { FastifyTypedInstance } from "../../server";
import { normalizePagination } from "../../utils/pagination";
import { AppError } from "../../utils/response-formatter-plugin/types";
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
    "/:onChainDealId/payer-funding",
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
          "Get the funding state of the deal's rail payer in FilecoinPay: until when the payer is funded and how many tokens are missing for the next settlement",
        params: GetDealByIdRequestSchema,
      },
    },
    async (request, reply) => {
      const { onChainDealId } = request.params;

      const deal = await getDealByOnChainIdFromDb(BigInt(onChainDealId));

      if (!deal || deal.railId === 0n) {
        throw new AppError(
          "Deal not found or has no payment rail",
          "RAIL_NOT_FOUND",
          404,
        );
      }

      return reply.success(await getDealPayerFunding(deal));
    },
  );

  fastify.get(
    "/payer-funding-summary",
    {
      schema: {
        description:
          "Funding summary of all payers of active deals in FilecoinPay, grouped by payer and token: tokens missing to cover the lockup up to now, to pass the next settlement of every rail and to pay all deals until they end",
      },
    },
    async (_, reply) => {
      return reply.success(await getPayersFundingSummary());
    },
  );

  done();
}
