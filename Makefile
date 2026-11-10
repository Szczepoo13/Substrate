# Substrate Mandate Hook
-include .env
export

MAINNET_RPC_URL ?= https://eth.drpc.org
FORK_BLOCK ?= 26385000
ANVIL_RPC := http://127.0.0.1:8545
# anvil default key #0 (local fork only)
LOCAL_PK := 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80

.PHONY: build test fmt fork deploy demo all backtest replay-export testnet testnet-origin reactive reactive-poke gas mutate

build:
	cd contracts && forge build
	pnpm -r build

test:
	cd contracts && forge test

gas:
	cd contracts && forge test --gas-report --match-contract Gas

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
	cd contracts && forge script script/DeployTestnet.s.sol:DeployOrigin --rpc-url $(SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow

# 2) destination: hooks, factory, Reactive receivers on Unichain Sepolia; then pools/vaults and seeding
testnet:
	cd contracts && forge script script/DeployTestnet.s.sol:DeployTestnet --rpc-url $(UNICHAIN_SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow
	cd contracts && DEPLOYMENTS=./deployments/unichain-sepolia.json forge script script/Setup.s.sol --rpc-url $(UNICHAIN_SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow
	cd contracts && DEPLOYMENTS=./deployments/unichain-sepolia.json forge script script/Seed.s.sol --rpc-url $(UNICHAIN_SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow

# 3) reactive contract on Lasna (same key as step 2: the receivers check the RVM id = deployer)
reactive:
	cd contracts && forge script script/DeployReactive.s.sol --rpc-url $(REACTIVE_RPC_URL) --private-key $(PRIVATE_KEY) --broadcast --slow

# 4) post NAV on Sepolia; Reactive relays it to Unichain Sepolia
reactive-poke:
	cd contracts && cast send $$(jq -r .navBeacon deployments/sepolia.json) "poke()" --rpc-url $(SEPOLIA_RPC_URL) --private-key $(PRIVATE_KEY)

mutate:
	python3 tools/mutation/mutate.py
