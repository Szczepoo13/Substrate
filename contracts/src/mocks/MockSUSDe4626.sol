// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Testnet / unit-test stand-in for sUSDe: an ERC-4626 over MockUSDe.
/// @dev `mint` (faucet) mints shares without assets; `accrue` donates assets to raise NAV (yield or donation).
contract MockSUSDe4626 is ERC4626 {
    constructor(IERC20 usde) ERC20("Mock Staked USDe", "sUSDe") ERC4626(usde) {}

    function faucet(address to, uint256 shares) external {
        _mint(to, shares);
    }
}
