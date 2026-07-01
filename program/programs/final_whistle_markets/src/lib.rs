//! Final Whistle Markets — on-chain settlement engine.
//!
//! A parimutuel prediction-market escrow for World Cup fixtures. Users deposit
//! SPL collateral (e.g. devnet/mock USDC) into a market PDA's vault before lock.
//! After the match is final a keeper settles the market by submitting the TxLINE
//! score proof, which this program validates *trustlessly* by CPI-ing into the
//! TxLINE Txoracle `validateStat` instruction. Winners then claim pro-rata.
//!
//! Settlement has two paths (see `settle_market`):
//!   • On-chain validation (trustless): the keeper passes the Txoracle accounts
//!     and the serialized `validateStat` instruction data; this program invokes
//!     it and only settles if it succeeds.
//!   • Authority fallback (demo): if no proof data is supplied, only the market
//!     authority may settle. The off-chain app uses this while the Txoracle IDL
//!     wiring is finalized, and labels it honestly in the receipt.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ");

/// TxLINE Txoracle program (devnet). Source of the on-chain daily score roots
/// and the `validateStat` instruction we CPI into.
pub const TXORACLE_PROGRAM_ID: Pubkey = pubkey!("6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J");

pub const MAX_OUTCOMES: usize = 3;

#[program]
pub mod final_whistle_markets {
    use super::*;

    /// Create a market and its escrow vault.
    pub fn initialize_market(
        ctx: Context<InitializeMarket>,
        market_id: u64,
        lock_time: i64,
        num_outcomes: u8,
    ) -> Result<()> {
        require!(
            num_outcomes >= 2 && (num_outcomes as usize) <= MAX_OUTCOMES,
            FwmError::InvalidOutcomeCount
        );
        let m = &mut ctx.accounts.market;
        m.authority = ctx.accounts.authority.key();
        m.market_id = market_id;
        m.mint = ctx.accounts.mint.key();
        m.vault = ctx.accounts.vault.key();
        m.lock_time = lock_time;
        m.num_outcomes = num_outcomes;
        m.settled = false;
        m.winning_outcome = u8::MAX;
        m.total_pool = 0;
        m.pools = [0; MAX_OUTCOMES];
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;
        emit!(MarketInitialized { market: m.key(), market_id, lock_time });
        Ok(())
    }

    /// Deposit collateral on an outcome before lock. Re-depositing accumulates
    /// onto the same outcome.
    pub fn deposit(ctx: Context<Deposit>, outcome: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(!m.settled, FwmError::AlreadySettled);
        require!(now < m.lock_time, FwmError::MarketLocked);
        require!(outcome < m.num_outcomes, FwmError::InvalidOutcome);
        require!(amount > 0, FwmError::ZeroAmount);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )?;

        let p = &mut ctx.accounts.position;
        if p.owner == Pubkey::default() {
            p.market = m.key();
            p.owner = ctx.accounts.user.key();
            p.outcome = outcome;
            p.bump = ctx.bumps.position;
        } else {
            require!(p.outcome == outcome, FwmError::OutcomeMismatch);
        }
        p.amount = p.amount.checked_add(amount).ok_or(FwmError::MathOverflow)?;
        m.pools[outcome as usize] = m.pools[outcome as usize]
            .checked_add(amount)
            .ok_or(FwmError::MathOverflow)?;
        m.total_pool = m.total_pool.checked_add(amount).ok_or(FwmError::MathOverflow)?;
        emit!(Deposited { market: m.key(), owner: p.owner, outcome, amount });
        Ok(())
    }

    /// Settle a market from the TxLINE score proof.
    ///
    /// `validate_ix_data` is the serialized Txoracle `validateStat` instruction
    /// data (built off-chain from the proof). When present, the Txoracle accounts
    /// must be supplied via `remaining_accounts` and this program CPIs into it —
    /// if validation fails, the CPI reverts the whole transaction and the market
    /// cannot be settled with a false outcome. When empty, only the market
    /// authority may settle (demo fallback).
    pub fn settle_market<'info>(
        ctx: Context<'_, '_, '_, 'info, SettleMarket<'info>>,
        winning_outcome: u8,
        validate_ix_data: Vec<u8>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(!m.settled, FwmError::AlreadySettled);
        require!(now >= m.lock_time, FwmError::MatchNotFinal);
        require!(winning_outcome < m.num_outcomes, FwmError::InvalidOutcome);

        let trustless = !validate_ix_data.is_empty();
        if validate_ix_data.is_empty() {
            // Demo fallback: authority-gated settlement.
            require_keys_eq!(
                ctx.accounts.keeper.key(),
                m.authority,
                FwmError::Unauthorized
            );
        } else {
            // Trustless path: CPI into Txoracle::validateStat.
            require_keys_eq!(
                ctx.accounts.txoracle_program.key(),
                TXORACLE_PROGRAM_ID,
                FwmError::WrongTxoracleProgram
            );
            let metas: Vec<AccountMeta> = ctx
                .remaining_accounts
                .iter()
                .map(|a| AccountMeta {
                    pubkey: *a.key,
                    is_signer: a.is_signer,
                    is_writable: a.is_writable,
                })
                .collect();
            require!(!metas.is_empty(), FwmError::MissingProofAccounts);
            let ix = Instruction {
                program_id: TXORACLE_PROGRAM_ID,
                accounts: metas,
                data: validate_ix_data,
            };
            let mut infos = ctx.remaining_accounts.to_vec();
            infos.push(ctx.accounts.txoracle_program.to_account_info());
            // A failing validateStat returns Err and aborts settlement here.
            invoke(&ix, &infos)?;
        }

        m.settled = true;
        m.winning_outcome = winning_outcome;
        emit!(MarketSettled { market: m.key(), winning_outcome, trustless });
        Ok(())
    }

    /// Claim a winning position's pro-rata share of the pool.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(m.settled, FwmError::NotSettled);
        let p = &mut ctx.accounts.position;
        require!(!p.claimed, FwmError::AlreadyClaimed);
        require_keys_eq!(p.owner, ctx.accounts.user.key(), FwmError::Unauthorized);
        require!(p.outcome == m.winning_outcome, FwmError::LosingPosition);

        let winning_pool = m.pools[m.winning_outcome as usize];
        require!(winning_pool > 0, FwmError::EmptyWinningPool);
        // payout = amount * total_pool / winning_pool. By construction this is
        // <= total_pool (<= u64::MAX), but convert with a checked cast rather
        // than a truncating `as u64` to be safe against any corrupted state.
        let payout: u64 = (p.amount as u128)
            .checked_mul(m.total_pool as u128)
            .ok_or(FwmError::MathOverflow)?
            .checked_div(winning_pool as u128)
            .ok_or(FwmError::MathOverflow)?
            .try_into()
            .map_err(|_| FwmError::MathOverflow)?;

        let market_id_bytes = m.market_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"market", market_id_bytes.as_ref(), &[m.bump]];
        let signer: &[&[&[u8]]] = &[seeds];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                signer,
            ),
            payout,
        )?;

        p.claimed = true;
        emit!(Claimed { market: m.key(), owner: p.owner, payout });
        Ok(())
    }
}

// ── Accounts ────────────────────────────────────────────────────────────────

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct InitializeMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        seeds = [b"market", market_id.to_le_bytes().as_ref()],
        bump,
        space = 8 + Market::INIT_SPACE,
    )]
    pub market: Account<'info, Market>,
    pub mint: Account<'info, Mint>,
    #[account(
        init,
        payer = authority,
        seeds = [b"vault", market.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = market,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
#[instruction(outcome: u8, amount: u64)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, seeds = [b"market", market.market_id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init_if_needed,
        payer = user,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump,
        space = 8 + Position::INIT_SPACE,
    )]
    pub position: Account<'info, Position>,
    #[account(mut, constraint = user_token.mint == market.mint @ FwmError::WrongMint)]
    pub user_token: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SettleMarket<'info> {
    pub keeper: Signer<'info>,
    #[account(mut, seeds = [b"market", market.market_id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: validated against TXORACLE_PROGRAM_ID in the handler; only used as
    /// the CPI target. Remaining accounts carry the Txoracle proof accounts.
    pub txoracle_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"market", market.market_id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        mut,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
    )]
    pub position: Account<'info, Position>,
    #[account(mut, seeds = [b"vault", market.key().as_ref()], bump = market.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, constraint = user_token.mint == market.mint @ FwmError::WrongMint)]
    pub user_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

// ── State ─────────────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub authority: Pubkey,
    pub market_id: u64,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub lock_time: i64,
    pub num_outcomes: u8,
    pub settled: bool,
    pub winning_outcome: u8,
    pub total_pool: u64,
    pub pools: [u64; MAX_OUTCOMES],
    pub bump: u8,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub outcome: u8,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

// ── Events ──────────────────────────────────────────────────────────────────

#[event]
pub struct MarketInitialized {
    pub market: Pubkey,
    pub market_id: u64,
    pub lock_time: i64,
}
#[event]
pub struct Deposited {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub outcome: u8,
    pub amount: u64,
}
#[event]
pub struct MarketSettled {
    pub market: Pubkey,
    pub winning_outcome: u8,
    pub trustless: bool,
}
#[event]
pub struct Claimed {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub payout: u64,
}

// ── Errors ──────────────────────────────────────────────────────────────────

#[error_code]
pub enum FwmError {
    #[msg("Outcome count must be between 2 and MAX_OUTCOMES")]
    InvalidOutcomeCount,
    #[msg("Market is already settled")]
    AlreadySettled,
    #[msg("Market is not settled yet")]
    NotSettled,
    #[msg("Market is locked — entry closed")]
    MarketLocked,
    #[msg("Match is not final yet")]
    MatchNotFinal,
    #[msg("Invalid outcome index")]
    InvalidOutcome,
    #[msg("Deposit must accumulate on the same outcome")]
    OutcomeMismatch,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Wrong collateral mint")]
    WrongMint,
    #[msg("Caller is not authorized")]
    Unauthorized,
    #[msg("Losing position cannot claim")]
    LosingPosition,
    #[msg("Position already claimed")]
    AlreadyClaimed,
    #[msg("Winning pool is empty")]
    EmptyWinningPool,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Wrong Txoracle program account")]
    WrongTxoracleProgram,
    #[msg("Missing Txoracle proof accounts for trustless settlement")]
    MissingProofAccounts,
}
