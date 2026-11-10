import { defineConfig } from "@wagmi/cli";
import { foundry } from "@wagmi/cli/plugins";

// ABIs straight from Foundry output; only the contracts the off-chain code talks to.
export default defineConfig({
  out: "src/generated.ts",
  plugins: [
    foundry({
      project: "../../contracts",
      forge: { build: false },
      include: [
        "SubstrateMandateHook.sol/**",
        "MandateVault.sol/**",
        "PoolFactory.sol/**",
        "NavOracle.sol/**",
        "SwapHelper.sol/**",
        "IPoolManager.sol/**",
        "MockUSDe.sol/**",
        "MockSUSDe4626.sol/**",
        "MockERC20Plain.sol/**",
        "NavBeacon.sol/**",
        "ReactiveNavOracle.sol/**",
        "RebaseTrigger.sol/**",
      ],
    }),
  ],
});
