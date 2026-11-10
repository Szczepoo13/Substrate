// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Testnet / unit-test stand-in for USDe. Anyone can mint (faucet).
contract MockUSDe is ERC20 {
    constructor() ERC20("Mock USDe", "USDe") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
