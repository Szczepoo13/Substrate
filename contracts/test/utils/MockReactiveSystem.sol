// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ISystemContract} from "reactive-omni/interfaces/ISystemContract.sol";

/// @notice Stand-in for the Reactive Network system contract (0x8888…8888, reactive-lib-omni) in forge: records
///         subscriptions and callback requests. Tests `vm.etch` its code at the system address.
contract MockReactiveSystem {
    /// @dev Same layout as the legacy IReactive.Callback event, so tests read requests the same way.
    event CallbackRequested(uint256 indexed chainId, address indexed recipient, uint64 indexed gasLimit, bytes payload);
    event Subscribed(
        address indexed subscriber,
        uint256 chainId,
        address contract_,
        uint256 topic0,
        uint256 topic1,
        uint256 topic2,
        uint256 topic3
    );

    mapping(address => uint256) public debts;

    /// @dev like the real system contract / callback proxy: a payment from a debtor settles its debt first
    receive() external payable {
        uint256 d = debts[msg.sender];
        debts[msg.sender] = msg.value >= d ? 0 : d - msg.value;
    }

    function setDebt(address c, uint256 amount) external {
        debts[c] = amount;
    }

    function debt(address c) external view returns (uint256) {
        return debts[c];
    }

    function subscribe(uint256 chainId, address c, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        emit Subscribed(msg.sender, chainId, c, t0, t1, t2, t3);
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external {}

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        emit CallbackRequested(c.chainId, c.recipient, c.gasLimit, c.payload);
    }

    function requestCallback(ISystemContract.CallbackVersion, bytes memory config) external {
        ISystemContract.CallbackConfiguration_V_1_0 memory c =
            abi.decode(config, (ISystemContract.CallbackConfiguration_V_1_0));
        emit CallbackRequested(c.chainId, c.recipient, c.gasLimit, c.payload);
    }
}
