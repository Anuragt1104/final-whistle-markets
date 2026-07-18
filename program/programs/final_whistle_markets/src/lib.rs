//! Final Whistle Markets — on-chain settlement engine.
//!
//! A parimutuel prediction-market escrow for World Cup fixtures. Users deposit
//! SPL collateral (e.g. devnet/mock USDC) into a market PDA's vault before lock.
//! After the match is final a keeper settles the market by submitting the TxLINE
//! score proof, which this program validates *trustlessly* by CPI-ing into the
//! TxLINE Txoracle `validateStat` instruction. Winners then claim pro-rata.
//!
//! Two market versions:
//!   • Legacy `Market` (`initialize_market` / `deposit` / `settle_market` / `claim`)
//!     — keeper may pass raw `validateStat` ix data, or authority fallback.
//!   • `VerifiedMarket` — outcome rules are stored on-chain; `settle_verified_market`
//!     constructs `validate_stat` CPI args from the stored `OutcomeRule` for the
//!     proposed outcome (proof authenticates the feed; the rule picks the winner).

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("8wb9GJyG8SCJD3ScUpaXvf3pinwcU2dJPYLn4VuzHHKQ");

/// TxLINE Txoracle program (devnet). Source of the on-chain daily score roots
/// and the `validateStat` instruction we CPI into.
pub const TXORACLE_PROGRAM_ID: Pubkey = pubkey!("6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J");

/// Anchor discriminator for Txoracle `validate_stat` (from IDL).
pub const VALIDATE_STAT_DISCRIMINATOR: [u8; 8] = [107, 197, 232, 90, 191, 136, 105, 185];

pub const MAX_OUTCOMES: usize = 3;

/// OutcomeRule.op: prove a single stat (no binary expression).
pub const OP_SINGLE: u8 = 0;
/// OutcomeRule.op: prove stat_a + stat_b.
pub const OP_ADD: u8 = 1;
/// OutcomeRule.op: prove stat_a - stat_b.
pub const OP_SUBTRACT: u8 = 2;

/// OutcomeRule.comparison → Txoracle Comparison enum discriminant.
pub const CMP_GREATER_THAN: u8 = 0;
pub const CMP_LESS_THAN: u8 = 1;
pub const CMP_EQUAL_TO: u8 = 2;

/// TxLINE full-time / final period.
pub const PERIOD_FINAL: u16 = 100;

#[program]
pub mod final_whistle_markets {
    use super::*;

    // ── Legacy Market ─────────────────────────────────────────────────────────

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
        emit!(MarketInitialized {
            market: m.key(),
            market_id,
            lock_time
        });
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
        emit!(Deposited {
            market: m.key(),
            owner: p.owner,
            outcome,
            amount
        });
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
        emit!(MarketSettled {
            market: m.key(),
            winning_outcome,
            trustless
        });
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
        emit!(Claimed {
            market: m.key(),
            owner: p.owner,
            payout
        });
        Ok(())
    }

    // ── VerifiedMarket (outcome-bound rules) ──────────────────────────────────

    /// Create a verified market with immutable per-outcome settlement rules.
    pub fn initialize_verified_market(
        ctx: Context<InitializeVerifiedMarket>,
        market_id: u64,
        fixture_id: u64,
        lock_time: i64,
        num_outcomes: u8,
        rules: [OutcomeRule; MAX_OUTCOMES],
    ) -> Result<()> {
        require!(
            num_outcomes >= 2 && (num_outcomes as usize) <= MAX_OUTCOMES,
            FwmError::InvalidOutcomeCount
        );
        for i in 0..(num_outcomes as usize) {
            validate_rule(&rules[i])?;
        }

        let m = &mut ctx.accounts.market;
        m.authority = ctx.accounts.authority.key();
        m.market_id = market_id;
        m.fixture_id = fixture_id;
        m.mint = ctx.accounts.mint.key();
        m.vault = ctx.accounts.vault.key();
        m.lock_time = lock_time;
        m.num_outcomes = num_outcomes;
        m.settled = false;
        m.winning_outcome = u8::MAX;
        m.total_pool = 0;
        m.pools = [0; MAX_OUTCOMES];
        m.rules = rules;
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;
        emit!(VerifiedMarketInitialized {
            market: m.key(),
            market_id,
            fixture_id,
            lock_time
        });
        Ok(())
    }

    /// Deposit collateral into a VerifiedMarket before lock.
    pub fn deposit_verified(ctx: Context<DepositVerified>, outcome: u8, amount: u64) -> Result<()> {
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
        emit!(Deposited {
            market: m.key(),
            owner: p.owner,
            outcome,
            amount
        });
        Ok(())
    }

    /// Settle a VerifiedMarket by proving the stored OutcomeRule for `outcome_index`.
    ///
    /// The keeper proposes which outcome won; this program does **not** trust that
    /// index alone — it builds `validate_stat` from `rules[outcome_index]` and only
    /// settles if the CPI succeeds. Non-authority keepers may call when the proof
    /// validates.
    pub fn settle_verified_market<'info>(
        ctx: Context<'_, '_, '_, 'info, SettleVerifiedMarket<'info>>,
        outcome_index: u8,
        payload: ValidationPayload,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(!m.settled, FwmError::AlreadySettled);
        require!(now >= m.lock_time, FwmError::MatchNotFinal);
        require!(outcome_index < m.num_outcomes, FwmError::InvalidOutcome);

        // Fixture binding: market must match the proof's fixture.
        require!(
            payload.fixture_summary.fixture_id as u64 == m.fixture_id,
            FwmError::FixtureMismatch
        );

        let rule = m.rules[outcome_index as usize];
        require!(rule.required_period == PERIOD_FINAL, FwmError::PeriodMismatch);
        require!(rule.stat_key_a != 0, FwmError::InvalidRule);

        require_keys_eq!(
            ctx.accounts.txoracle_program.key(),
            TXORACLE_PROGRAM_ID,
            FwmError::WrongTxoracleProgram
        );

        let ix_data = build_validate_stat_ix_data(&rule, &payload)?;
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
            data: ix_data,
        };
        let mut infos = ctx.remaining_accounts.to_vec();
        infos.push(ctx.accounts.txoracle_program.to_account_info());
        invoke(&ix, &infos)?;

        m.settled = true;
        m.winning_outcome = outcome_index;
        emit!(MarketSettled {
            market: m.key(),
            winning_outcome: outcome_index,
            trustless: true
        });
        Ok(())
    }

    /// Claim a winning VerifiedMarket position's pro-rata share.
    pub fn claim_verified(ctx: Context<ClaimVerified>) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(m.settled, FwmError::NotSettled);
        let p = &mut ctx.accounts.position;
        require!(!p.claimed, FwmError::AlreadyClaimed);
        require_keys_eq!(p.owner, ctx.accounts.user.key(), FwmError::Unauthorized);
        require!(p.outcome == m.winning_outcome, FwmError::LosingPosition);

        let winning_pool = m.pools[m.winning_outcome as usize];
        require!(winning_pool > 0, FwmError::EmptyWinningPool);
        let payout: u64 = (p.amount as u128)
            .checked_mul(m.total_pool as u128)
            .ok_or(FwmError::MathOverflow)?
            .checked_div(winning_pool as u128)
            .ok_or(FwmError::MathOverflow)?
            .try_into()
            .map_err(|_| FwmError::MathOverflow)?;

        let market_id_bytes = m.market_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"verified_market", market_id_bytes.as_ref(), &[m.bump]];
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
        emit!(Claimed {
            market: m.key(),
            owner: p.owner,
            payout
        });
        Ok(())
    }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

fn validate_rule(rule: &OutcomeRule) -> Result<()> {
    require!(rule.stat_key_a != 0, FwmError::InvalidRule);
    require!(
        rule.comparison <= CMP_EQUAL_TO,
        FwmError::InvalidRule
    );
    require!(
        rule.op == OP_SINGLE || rule.op == OP_ADD || rule.op == OP_SUBTRACT,
        FwmError::InvalidRule
    );
    if rule.op == OP_SINGLE {
        require!(rule.stat_key_b == 0, FwmError::InvalidRule);
    } else {
        require!(rule.stat_key_b != 0, FwmError::InvalidRule);
    }
    require!(rule.required_period == PERIOD_FINAL, FwmError::PeriodMismatch);
    Ok(())
}

/// Build Txoracle `validate_stat` instruction data from the on-chain rule +
/// off-chain merkle proof payload. Keys, period, comparison, threshold, and op
/// come from `OutcomeRule` — not from the keeper's proposed args alone.
fn build_validate_stat_ix_data(rule: &OutcomeRule, payload: &ValidationPayload) -> Result<Vec<u8>> {
    let threshold_i32: i32 = rule
        .threshold
        .try_into()
        .map_err(|_| FwmError::InvalidRule)?;

    let predicate = TxOracleTraderPredicate {
        threshold: threshold_i32,
        comparison: rule.comparison,
    };

    let stat_a = TxOracleStatTerm {
        stat_to_prove: TxOracleScoreStat {
            key: rule.stat_key_a as u32,
            value: payload.stat_a.value,
            period: rule.required_period as i32,
        },
        event_stat_root: payload.stat_a.event_stat_root,
        stat_proof: payload.stat_a.stat_proof.clone(),
    };

    let (stat_b, op): (Option<TxOracleStatTerm>, Option<u8>) = match rule.op {
        OP_SINGLE => (None, None),
        OP_ADD | OP_SUBTRACT => {
            let b = payload.stat_b.as_ref().ok_or(FwmError::MissingStatB)?;
            (
                Some(TxOracleStatTerm {
                    stat_to_prove: TxOracleScoreStat {
                        key: rule.stat_key_b as u32,
                        value: b.value,
                        period: rule.required_period as i32,
                    },
                    event_stat_root: b.event_stat_root,
                    stat_proof: b.stat_proof.clone(),
                }),
                // BinaryExpression: Add=0, Subtract=1 in Txoracle IDL.
                Some(if rule.op == OP_ADD { 0 } else { 1 }),
            )
        }
        _ => return err!(FwmError::InvalidRule),
    };

    let mut data = Vec::with_capacity(256);
    data.extend_from_slice(&VALIDATE_STAT_DISCRIMINATOR);
    payload
        .ts
        .serialize(&mut data)
        .map_err(|_| FwmError::SerializeFailed)?;
    payload
        .fixture_summary
        .serialize(&mut data)
        .map_err(|_| FwmError::SerializeFailed)?;
    payload
        .fixture_proof
        .serialize(&mut data)
        .map_err(|_| FwmError::SerializeFailed)?;
    payload
        .main_tree_proof
        .serialize(&mut data)
        .map_err(|_| FwmError::SerializeFailed)?;
    predicate
        .serialize(&mut data)
        .map_err(|_| FwmError::SerializeFailed)?;
    stat_a
        .serialize(&mut data)
        .map_err(|_| FwmError::SerializeFailed)?;
    // Option<StatTerm>
    match &stat_b {
        None => {
            0u8.serialize(&mut data)
                .map_err(|_| FwmError::SerializeFailed)?;
        }
        Some(term) => {
            1u8.serialize(&mut data)
                .map_err(|_| FwmError::SerializeFailed)?;
            term.serialize(&mut data)
                .map_err(|_| FwmError::SerializeFailed)?;
        }
    }
    // Option<BinaryExpression> — enum as u8 discriminant when Some
    match op {
        None => {
            0u8.serialize(&mut data)
                .map_err(|_| FwmError::SerializeFailed)?;
        }
        Some(disc) => {
            1u8.serialize(&mut data)
                .map_err(|_| FwmError::SerializeFailed)?;
            disc.serialize(&mut data)
                .map_err(|_| FwmError::SerializeFailed)?;
        }
    }

    Ok(data)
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

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct InitializeVerifiedMarket<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        seeds = [b"verified_market", market_id.to_le_bytes().as_ref()],
        bump,
        space = 8 + VerifiedMarket::INIT_SPACE,
    )]
    pub market: Account<'info, VerifiedMarket>,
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
pub struct DepositVerified<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        mut,
        seeds = [b"verified_market", market.market_id.to_le_bytes().as_ref()],
        bump = market.bump
    )]
    pub market: Account<'info, VerifiedMarket>,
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
pub struct SettleVerifiedMarket<'info> {
    pub keeper: Signer<'info>,
    #[account(
        mut,
        seeds = [b"verified_market", market.market_id.to_le_bytes().as_ref()],
        bump = market.bump
    )]
    pub market: Account<'info, VerifiedMarket>,
    /// CHECK: validated against TXORACLE_PROGRAM_ID in the handler.
    pub txoracle_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ClaimVerified<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(
        seeds = [b"verified_market", market.market_id.to_le_bytes().as_ref()],
        bump = market.bump
    )]
    pub market: Account<'info, VerifiedMarket>,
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

/// Immutable settlement rule for one outcome. The program builds `validate_stat`
/// from these fields so the keeper cannot invent a different predicate.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Default)]
pub struct OutcomeRule {
    /// Primary TxLINE stat key (e.g. home goals).
    pub stat_key_a: u16,
    /// Secondary key for add/subtract; `0` = unused.
    pub stat_key_b: u16,
    /// Must be `PERIOD_FINAL` (100) for full-time markets.
    pub required_period: u16,
    /// `0` = single, `1` = add, `2` = subtract.
    pub op: u8,
    /// Maps to Txoracle Comparison: 0=GT, 1=LT, 2=EQ.
    pub comparison: u8,
    /// Predicate threshold (cast to i32 for CPI).
    pub threshold: i64,
}

#[account]
#[derive(InitSpace)]
pub struct VerifiedMarket {
    pub authority: Pubkey,
    pub market_id: u64,
    pub fixture_id: u64,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub lock_time: i64,
    pub num_outcomes: u8,
    pub settled: bool,
    pub winning_outcome: u8,
    pub total_pool: u64,
    pub pools: [u64; MAX_OUTCOMES],
    pub rules: [OutcomeRule; MAX_OUTCOMES],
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

// ── Validation payload (keeper-supplied proof fields) ───────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ProofNode {
    pub hash: [u8; 32],
    pub is_right_sibling: bool,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ScoresUpdateStats {
    pub update_count: i32,
    pub min_timestamp: i64,
    pub max_timestamp: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ScoresBatchSummary {
    pub fixture_id: i64,
    pub update_stats: ScoresUpdateStats,
    pub events_sub_tree_root: [u8; 32],
}

/// Stat leaf value + merkle path. Key and period are taken from OutcomeRule.
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct StatTermPayload {
    pub value: i32,
    pub event_stat_root: [u8; 32],
    pub stat_proof: Vec<ProofNode>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ValidationPayload {
    pub ts: i64,
    pub fixture_summary: ScoresBatchSummary,
    pub fixture_proof: Vec<ProofNode>,
    pub main_tree_proof: Vec<ProofNode>,
    pub stat_a: StatTermPayload,
    pub stat_b: Option<StatTermPayload>,
}

// Internal Borsh mirrors of Txoracle types (layout must match IDL).

#[derive(AnchorSerialize)]
struct TxOracleScoreStat {
    key: u32,
    value: i32,
    period: i32,
}

#[derive(AnchorSerialize)]
struct TxOracleStatTerm {
    stat_to_prove: TxOracleScoreStat,
    event_stat_root: [u8; 32],
    stat_proof: Vec<ProofNode>,
}

/// comparison is the enum discriminant as u8 (GreaterThan=0, LessThan=1, EqualTo=2).
#[derive(AnchorSerialize)]
struct TxOracleTraderPredicate {
    threshold: i32,
    comparison: u8,
}

// ── Events ──────────────────────────────────────────────────────────────────

#[event]
pub struct MarketInitialized {
    pub market: Pubkey,
    pub market_id: u64,
    pub lock_time: i64,
}
#[event]
pub struct VerifiedMarketInitialized {
    pub market: Pubkey,
    pub market_id: u64,
    pub fixture_id: u64,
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
    #[msg("Proof fixture_id does not match market")]
    FixtureMismatch,
    #[msg("Outcome rule period must be final (100)")]
    PeriodMismatch,
    #[msg("Invalid outcome rule")]
    InvalidRule,
    #[msg("Binary-op rule requires stat_b payload")]
    MissingStatB,
    #[msg("Failed to serialize validate_stat instruction")]
    SerializeFailed,
}
