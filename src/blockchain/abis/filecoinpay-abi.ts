import { Abi } from "viem";

export const FILECOIN_PAY_CONTRACT_ABI = [
  {
    inputs: [
      { internalType: "uint256", name: "railId", type: "uint256" },
      { internalType: "uint256", name: "untilEpoch", type: "uint256" },
    ],
    name: "settleRail",
    outputs: [
      { internalType: "uint256", name: "totalSettledAmount", type: "uint256" },
      { internalType: "uint256", name: "totalNetPayeeAmount", type: "uint256" },
      {
        internalType: "uint256",
        name: "totalOperatorCommission",
        type: "uint256",
      },
      { internalType: "uint256", name: "totalNetworkFee", type: "uint256" },
      { internalType: "uint256", name: "finalSettledEpoch", type: "uint256" },
      { internalType: "string", name: "note", type: "string" },
    ],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [{ internalType: "uint256", name: "railId", type: "uint256" }],
    name: "getRail",
    outputs: [
      {
        components: [
          { internalType: "contract IERC20", name: "token", type: "address" },
          { internalType: "address", name: "from", type: "address" },
          { internalType: "address", name: "to", type: "address" },
          { internalType: "address", name: "operator", type: "address" },
          { internalType: "address", name: "validator", type: "address" },
          { internalType: "uint256", name: "paymentRate", type: "uint256" },
          { internalType: "uint256", name: "lockupPeriod", type: "uint256" },
          { internalType: "uint256", name: "lockupFixed", type: "uint256" },
          { internalType: "uint256", name: "settledUpTo", type: "uint256" },
          { internalType: "uint256", name: "endEpoch", type: "uint256" },
          {
            internalType: "uint256",
            name: "commissionRateBps",
            type: "uint256",
          },
          {
            internalType: "address",
            name: "serviceFeeRecipient",
            type: "address",
          },
        ],
        internalType: "struct FilecoinPayV1.RailView",
        name: "",
        type: "tuple",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      { internalType: "contract IERC20", name: "", type: "address" },
      { internalType: "address", name: "", type: "address" },
    ],
    name: "accounts",
    outputs: [
      { internalType: "uint256", name: "funds", type: "uint256" },
      { internalType: "uint256", name: "lockupCurrent", type: "uint256" },
      { internalType: "uint256", name: "lockupRate", type: "uint256" },
      {
        internalType: "uint256",
        name: "lockupLastSettledAt",
        type: "uint256",
      },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const satisfies Abi;
