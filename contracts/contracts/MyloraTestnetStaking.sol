// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title MyloraTestnetStaking
 * @notice TESTNET-ONLY staking vault compatible with MyloraStake evm_flexible_staking
 *         and evm_fixed_lock_staking approved adapters.
 * @dev Implements Synthetix-style continuous reward accounting with principal isolation
 *      so reward claims can never draw down user-staked principal when stakingToken == rewardsToken.
 *      Do NOT deploy to Mainnet without a formal external security audit.
 */
contract MyloraTestnetStaking is ReentrancyGuard, Pausable, Ownable2Step {
    using SafeERC20 for IERC20;

    IERC20 public immutable stakingToken;
    IERC20 public immutable rewardsToken;

    uint256 public lockDuration;
    uint256 public minStake;
    uint256 public rewardsDuration;
    uint256 public periodFinish;
    uint256 public rewardRate;
    uint256 public lastUpdateTime;
    uint256 public rewardPerTokenStored;

    uint256 private _totalSupply;
    mapping(address => uint256) private _balances;
    mapping(address => uint256) public stakingStartTime;
    mapping(address => uint256) public unlockTime;
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards;

    event Staked(address indexed user, uint256 amount, uint256 startTimestamp, uint256 unlockTimestamp);
    event Unstaked(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 reward);
    event RewardAdded(uint256 reward, uint256 duration);
    event LockDurationUpdated(uint256 newLockDuration);
    event MinStakeUpdated(uint256 newMinStake);

    error ZeroAmount();
    error BelowMinimumStake(uint256 provided, uint256 minimum);
    error InsufficientStakedBalance(uint256 requested, uint256 available);
    error StillLocked(uint256 unlockTimestamp, uint256 currentTimestamp);
    error InsufficientRewardLiquidity(uint256 requested, uint256 available);
    error RewardRateZero();
    error ZeroAddress();
    error InvalidDuration();

    constructor(
        address stakingToken_,
        address rewardsToken_,
        uint256 lockDuration_,
        uint256 minStake_,
        uint256 rewardsDuration_
    ) Ownable(msg.sender) {
        if (stakingToken_ == address(0) || rewardsToken_ == address(0)) revert ZeroAddress();
        if (rewardsDuration_ == 0) revert InvalidDuration();
        stakingToken = IERC20(stakingToken_);
        rewardsToken = IERC20(rewardsToken_);
        lockDuration = lockDuration_;
        minStake = minStake_;
        rewardsDuration = rewardsDuration_;
    }

    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateTime = lastTimeRewardApplicable();
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    function totalSupply() external view returns (uint256) {
        return _totalSupply;
    }

    function balanceOf(address account) external view returns (uint256) {
        return _balances[account];
    }

    function lastTimeRewardApplicable() public view returns (uint256) {
        return block.timestamp < periodFinish ? block.timestamp : periodFinish;
    }

    function rewardPerToken() public view returns (uint256) {
        if (_totalSupply == 0) {
            return rewardPerTokenStored;
        }
        return
            rewardPerTokenStored +
            (((lastTimeRewardApplicable() - lastUpdateTime) * rewardRate * 1e18) / _totalSupply);
    }

    function earned(address account) public view returns (uint256) {
        return
            ((_balances[account] * (rewardPerToken() - userRewardPerTokenPaid[account])) / 1e18) +
            rewards[account];
    }

    function availableRewardLiquidity() public view returns (uint256) {
        uint256 bal = rewardsToken.balanceOf(address(this));
        if (address(rewardsToken) == address(stakingToken)) {
            return bal > _totalSupply ? bal - _totalSupply : 0;
        }
        return bal;
    }

    function stake(uint256 amount) external nonReentrant whenNotPaused updateReward(msg.sender) {
        if (amount == 0) revert ZeroAmount();
        if (amount < minStake) revert BelowMinimumStake(amount, minStake);

        if (_balances[msg.sender] == 0) {
            stakingStartTime[msg.sender] = block.timestamp;
        }
        _totalSupply += amount;
        _balances[msg.sender] += amount;

        uint256 newUnlock = lockDuration > 0 ? block.timestamp + lockDuration : 0;
        if (newUnlock > unlockTime[msg.sender]) {
            unlockTime[msg.sender] = newUnlock;
        }

        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Staked(msg.sender, amount, stakingStartTime[msg.sender], unlockTime[msg.sender]);
    }

    function unstake(uint256 amount) public nonReentrant updateReward(msg.sender) {
        if (amount == 0) revert ZeroAmount();
        uint256 stakedBal = _balances[msg.sender];
        if (amount > stakedBal) revert InsufficientStakedBalance(amount, stakedBal);
        if (block.timestamp < unlockTime[msg.sender]) {
            revert StillLocked(unlockTime[msg.sender], block.timestamp);
        }

        _totalSupply -= amount;
        uint256 remaining = stakedBal - amount;
        _balances[msg.sender] = remaining;
        if (remaining == 0) {
            stakingStartTime[msg.sender] = 0;
            unlockTime[msg.sender] = 0;
        }

        stakingToken.safeTransfer(msg.sender, amount);
        emit Unstaked(msg.sender, amount);
    }

    function withdraw(uint256 amount) external {
        unstake(amount);
    }

    function claimRewards() public nonReentrant updateReward(msg.sender) {
        uint256 reward = rewards[msg.sender];
        if (reward > 0) {
            uint256 avail = availableRewardLiquidity();
            if (reward > avail) revert InsufficientRewardLiquidity(reward, avail);
            rewards[msg.sender] = 0;
            rewardsToken.safeTransfer(msg.sender, reward);
            emit RewardPaid(msg.sender, reward);
        }
    }

    function getReward() external {
        claimRewards();
    }

    function fundAndNotifyRewardAmount(uint256 reward)
        external
        onlyOwner
        updateReward(address(0))
    {
        if (reward == 0) revert ZeroAmount();
        rewardsToken.safeTransferFrom(msg.sender, address(this), reward);

        if (block.timestamp >= periodFinish) {
            rewardRate = reward / rewardsDuration;
        } else {
            uint256 remaining = periodFinish - block.timestamp;
            uint256 leftover = remaining * rewardRate;
            rewardRate = (reward + leftover) / rewardsDuration;
        }

        if (rewardRate == 0) revert RewardRateZero();

        uint256 requiredReward = rewardRate * rewardsDuration;
        uint256 avail = availableRewardLiquidity();
        if (requiredReward > avail) {
            revert InsufficientRewardLiquidity(requiredReward, avail);
        }

        lastUpdateTime = block.timestamp;
        periodFinish = block.timestamp + rewardsDuration;
        emit RewardAdded(reward, rewardsDuration);
    }

    function setLockDuration(uint256 newLockDuration) external onlyOwner {
        lockDuration = newLockDuration;
        emit LockDurationUpdated(newLockDuration);
    }

    function setMinStake(uint256 newMinStake) external onlyOwner {
        minStake = newMinStake;
        emit MinStakeUpdated(newMinStake);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }
}
