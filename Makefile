# Substrate Mandate Hook
-include .env
export
# the LLM key belongs to apps/agent-server alone (it reads .env itself); the addresses computed with $(shell cast ...)
# are passed explicitly where a recipe needs them, so not exporting them keeps that from running for every target
unexport ANTHROPIC_API_KEY DEPLOYER REACTIVE_SENDER

MAINNET_RPC_URL ?= https://eth.drpc.org
FORK_BLOCK ?= 26385000
ANVIL_RPC := http://127.0.0.1:8545
# anvil default key #0 (local fork only)
LOCAL_PK := 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
# testnet deployer = address of PRIVATE_KEY (empty if unset)
DEPLOYER = $(shell [ -n "$(PRIVATE_KEY)" ] && cast wallet address --private-key $(PRIVATE_KEY) 2>/dev/null)

.PHONY: claims lp-replay incidents build test fmt fork deploy demo all backtest replay-export testnet testnet-setup testnet-origin testnet-smoke testnet-attack testnet-fork reactive reactive-poke gas mutate

build:
	cd contracts && forge build
	pnpm -r build

test:
	cd contracts && forge test

gas:
	cd contracts && forge test --gas-report --match-contract Gas

# every guarantee in the README, the tests that check it, PASS/FAIL now (local, no RPC)
claims:
	python3 tools/claims.py

# Mandate Replay of a real exploit: the four Gamma vaults hit on Arbitrum on 04.01.2024 (needs ARBITRUM_RPC_URL: archive)
incidents:
	cd packages/adherence && pnpm exec tsx src/incidents.ts

# Mandate Replay: the real wstETH/WETH pool's most active LPs, 30 days, through the hook's rules (archive logs, cached)
lp-replay:
	cd packages/adherence && LOGS_CHUNK=99 pnpm exec tsx src/lp-replay.ts --pool 0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa --nav wsteth --days 30

fmt:
	cd contracts && forge fmt --check

# Mainnet fork. Chain id stays 1 (never 31337) so the canonical PoolManager is used.
fork:
	anvil --fork-url $(MAINNET_RPC_URL) --fork-block-number $(FORK_BLOCK) --chain-id 1

# Phase 1 deploy, warp past the 7-day implementation timelock (fork only), phase 2 setup.
deploy:
	cd contracts && forge script script/Deploy.s.sol --rpc-url $(ANVIL_RPC) --private-key $(LOCAL_PK) --broadcast --slow
	cast rpc evm_increaseTime 604900 --rpc-url $(ANVIL_RPC) >/dev/null
	cast rpc evm_mine --rpc-url $(ANVIL_RPC) >/dev/null
	cd contracts && forge script script/Setup.s.sol --rpc-url $(ANVIL_RPC) --private-key $(LOCAL_PK) --broadcast --slow
	@echo "addresses: contracts/deployments/local.json"

demo:
	pnpm --filter @substrate/scenarios demo

all: build test deploy demo

backtest:
	pnpm --filter @substrate/adherence backtest

replay-export:
	pnpm --filter @substrate/scenarios replay-export

# ---- testnets (real deploys; PRIVATE_KEY needs Sepolia ETH, Unichain Sepolia ETH and Lasna lREACT)
# 1) origin: mock sUSDe (ERC-4626) + NavBeacon on Ethereum Sepolia
testnet-origin:
	# Sepolia reprices state creation (node estimates ~6.6x forge 1.4.2's local EVM): give 10x gas limits
	@cd contracts && forge script script/DeployTestnet.s.sol:DeployOrigin --rpc-url $(SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow --gas-estimate-multiplier 1000

# the address SubstrateReactive will get on Lasna (next CREATE of the deployer there): the receivers are bound to it
REACTIVE_SENDER = $(shell cast compute-address $(DEPLOYER) --nonce $$(cast nonce $(DEPLOYER) --rpc-url $(REACTIVE_RPC_URL)) 2>/dev/null | awk '{print $$NF}')

# 2) destination: hooks, factory, Reactive receivers on Unichain Sepolia; then pools/vaults and seeding.
#    Run `make reactive` next, before any other Lasna tx from this key (the prediction is checked there).
testnet:
	@test -n "$(REACTIVE_SENDER)" || (echo "can't predict the Lasna address (REACTIVE_RPC_URL?)" && exit 1)
	@cd contracts && REACTIVE_SENDER=$(REACTIVE_SENDER) forge script script/DeployTestnet.s.sol:DeployTestnet --rpc-url $(UNICHAIN_SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow
	$(MAKE) testnet-setup

# pools, vaults, approvals, seeding (re-runnable on its own if a public RPC hiccups mid-way)
testnet-setup:
	@cd contracts && DEPLOYMENTS=./deployments/unichain-sepolia.json ALLOCATOR_BOT=$(DEPLOYER) ALLOCATOR_AGENT=$(DEPLOYER) ALLOCATOR_GREEDY=$(DEPLOYER) forge script script/Setup.s.sol --rpc-url $(UNICHAIN_SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow
	@cd contracts && DEPLOYMENTS=./deployments/unichain-sepolia.json forge script script/Seed.s.sol --rpc-url $(UNICHAIN_SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow

# smoke test on the real testnet (after `make testnet`)
testnet-smoke:
	cd packages/scenarios && RPC_URL=$(UNICHAIN_SEPOLIA_RPC_URL) CHAIN_ID=1301 DEPLOYMENTS=../../contracts/deployments/unichain-sepolia.json npx tsx src/testnet-smoke.ts

# the demo's attack on the live pools: push, AI agent plan (AGENT_URL = agent server for a real Claude call), verdicts
testnet-attack:
	cd packages/scenarios && RPC_URL=$(UNICHAIN_SEPOLIA_RPC_URL) CHAIN_ID=1301 DEPLOYMENTS=../../contracts/deployments/unichain-sepolia.json npx tsx src/testnet-attack.ts

# rehearsal: the same testnet scripts + smoke test on an anvil fork of Unichain Sepolia (no faucet needed)
UNI_FORK_RPC := http://127.0.0.1:8546
testnet-fork:
	@cast chain-id --rpc-url $(UNI_FORK_RPC) | grep -q 1301 || (echo "start it first: anvil --fork-url $(UNICHAIN_SEPOLIA_RPC_URL) --chain-id 1301 --port 8546" && exit 1)
	cast rpc anvil_setBalance $(DEPLOYER) 0x56BC75E2D63100000 --rpc-url $(UNI_FORK_RPC) >/dev/null
	@cd contracts && REACTIVE_SENDER=$(or $(REACTIVE_SENDER),0x00000000000000000000000000000000c0ffee02) DEPLOYMENTS_OUT=./deployments/local-unichain-fork.json forge script script/DeployTestnet.s.sol:DeployTestnet --rpc-url $(UNI_FORK_RPC) --private-key $(PRIVATE_KEY) --broadcast --slow
	@cd contracts && DEPLOYMENTS=./deployments/local-unichain-fork.json ALLOCATOR_BOT=$(DEPLOYER) ALLOCATOR_AGENT=$(DEPLOYER) ALLOCATOR_GREEDY=$(DEPLOYER) forge script script/Setup.s.sol --rpc-url $(UNI_FORK_RPC) --private-key $(PRIVATE_KEY) --broadcast --slow
	@cd contracts && DEPLOYMENTS=./deployments/local-unichain-fork.json forge script script/Seed.s.sol --rpc-url $(UNI_FORK_RPC) --private-key $(PRIVATE_KEY) --broadcast --slow
	cd packages/scenarios && FORK=1 RPC_URL=$(UNI_FORK_RPC) CHAIN_ID=1301 DEPLOYMENTS=../../contracts/deployments/local-unichain-fork.json npx tsx src/testnet-smoke.ts

# 3) reactive contract on Lasna (same key as step 2, at the address the receivers were bound to)
reactive:
	@cd contracts && forge script script/DeployReactive.s.sol --rpc-url $(REACTIVE_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow

# 4) post NAV on Sepolia; Reactive relays it to Unichain Sepolia
reactive-poke:
	@cd contracts && cast send $$(jq -r .navBeacon deployments/sepolia.json) "poke()" --rpc-url $(SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY)

mutate:
	python3 tools/mutation/mutate.py
