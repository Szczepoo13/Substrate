// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {AbstractCallback} from "reactive-lib/abstract-base/AbstractCallback.sol";
import {IMandateVault} from "../interfaces/IMandateVault.sol";
import {IPoolFactory} from "../interfaces/IPoolFactory.sol";

/// @title RebaseTrigger (destination chain)
/// @notice Reactive Network calls this when the pool trades near NAV; it re-bases a vault's base position if needed.
/// @dev Same auth as ReactiveNavOracle. After auth it never reverts: the vault's public rebase path does its own
///      checks (needsRebase and |tick - navTick| <= maxPublicRebaseNavBps), so a bad trigger only costs gas.
contract RebaseTrigger is AbstractCallback {
    IPoolFactory public immutable factory;

    event Triggered(address indexed vault, bool needed, bool ok, bytes reason);

    constructor(address callbackProxy, IPoolFactory _factory) payable AbstractCallback(callbackProxy) {
        factory = _factory;
    }

    function trigger(address rvm, address vault) external authorizedSenderOnly rvmIdOnly(rvm) {
        if (!factory.isVault(vault)) {
            emit Triggered(vault, false, false, "not a vault");
            return;
        }
        bool needed;
        try IMandateVault(vault).needsRebase() returns (bool n) {
            needed = n;
        } catch (bytes memory r) {
            emit Triggered(vault, false, false, r);
            return;
        }
        if (!needed) {
            emit Triggered(vault, false, false, "");
            return;
        }
        try IMandateVault(vault).rebaseBase() {
            emit Triggered(vault, true, true, "");
        } catch (bytes memory r) {
            emit Triggered(vault, true, false, r);
        }
    }
}
