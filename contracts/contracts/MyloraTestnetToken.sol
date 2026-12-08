// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title MyloraTestnetToken
 * @notice TESTNET-ONLY ERC-20 token for Sepolia verification of MyloraStake.
 * @dev Supports configurable decimals and capped owner-controlled testnet minting.
 *      Do NOT deploy to Ethereum Mainnet.
 */
contract MyloraTestnetToken is ERC20, Ownable2Step {
    uint256 public constant MAX_FAUCET_MINT = 1_000_000e18;
    uint8 private immutable _customDecimals;

    error InvalidDecimals(uint8 provided);
    error ZeroMintAmount();
    error MintCapExceeded(uint256 requested, uint256 maxAllowed);

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 initialSupply
    ) ERC20(name_, symbol_) Ownable(msg.sender) {
        if (decimals_ > 18) revert InvalidDecimals(decimals_);
        _customDecimals = decimals_;
        if (initialSupply > 0) {
            _mint(msg.sender, initialSupply);
        }
    }

    function decimals() public view override returns (uint8) {
        return _customDecimals;
    }

    function mintTestTokens(address to, uint256 amount) external onlyOwner {
        if (amount == 0) revert ZeroMintAmount();
        if (amount > MAX_FAUCET_MINT) revert MintCapExceeded(amount, MAX_FAUCET_MINT);
        _mint(to, amount);
    }
}
