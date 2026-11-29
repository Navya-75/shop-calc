const moneyScale = 100n;

function toMinorUnits(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).replace(/,/g, "").trim();
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const negative = text.startsWith("-");
  const clean = negative ? text.slice(1) : text;
  const [whole, fraction = ""] = clean.split(".");
  const amount = BigInt(whole) * moneyScale + BigInt((fraction + "00").slice(0, 2));
  return negative ? -amount : amount;
}

function fromMinorUnits(value) {
  if (value === null || value === undefined) return null;
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / moneyScale;
  const fraction = String(absolute % moneyScale).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function cleanNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

function multiplyMoney(rate, quantity) {
  const unit = toMinorUnits(rate);
  const count = cleanNumber(quantity);
  if (unit === null || count === null || !Number.isInteger(count)) return null;
  return fromMinorUnits(unit * BigInt(count));
}

function normalizeName(value) {
  let name = String(value ?? "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, " ").trim();
  name = name.replace(/\b(?:Q|P|N|D|L|TIN|JM|150|2L)\s*$/, "").trim();
  return name.replace(/\s+/g, "");
}

function normalizeSize(value) {
  const text = String(value ?? "").toUpperCase().replace(/\s/g, "");
  const aliases = { Q: "750ML", QUART: "750ML", P: "375ML", N: "180ML", D: "90ML", L: "1000ML", TIN: "500ML" };
  return aliases[text] ?? text;
}

function findRate(entry, rates) {
  const selectedRateId = cleanNumber(entry.corrected?.rateItemId ?? entry.rateItemId);
  if (selectedRateId !== null) {
    const selectedRate = rates.find(rate => Number(rate.id) === selectedRateId);
    if (selectedRate) return { rate: selectedRate, match: "manual" };
  }
  const brand = normalizeName(entry.corrected?.brand ?? entry.brand);
  const size = normalizeSize(entry.corrected?.size ?? entry.size);
  const matched = rates.filter(rate => normalizeSize(rate.size) === size && normalizeName(rate.name) === brand);
  if (matched.length === 1) return { rate: matched[0], match: "exact" };
  if (matched.length > 1) return { rate: null, match: "duplicate" };
  return { rate: null, match: "missing" };
}

function calculateEntry(entry, rates, config = {}) {
  const read = { ...entry, ...(entry.corrected ?? {}) };
  const result = {
    ...entry,
    ...read,
    corrected: entry.corrected ?? null,
    governmentRate: null,
    rateUsed: null,
    calculatedSold: null,
    expectedAmount: null,
    stockValue: null,
    difference: null,
    status: "NEEDS REVIEW",
    explanation: "Confirm the handwriting and the approved rate before using this row.",
  };

  try {
    const match = findRate(read, rates);
    if (match.rate) {
      result.governmentRate = String(match.rate.rate);
      result.rateUsed = String(match.rate.rate);
      if (match.rate.approved) {
        if (config.stockValueEnabled && cleanNumber(read.cb) !== null) {
          result.stockValue = multiplyMoney(match.rate.rate, read.cb);
        }
        if (config.amountFormulaEnabled && cleanNumber(read.sold) !== null) {
          result.expectedAmount = multiplyMoney(match.rate.rate, read.sold);
        }
        if (config.soldFormulaEnabled && [read.ob, read.rb ?? 0, read.cb].every(value => cleanNumber(value) !== null)) {
          result.calculatedSold = cleanNumber(read.ob) + cleanNumber(read.rb ?? 0) - cleanNumber(read.cb);
        }
      }
      if (!match.rate.approved) result.explanation = "This workbook row is imported, but its rate source has not been approved yet.";
    } else {
      result.explanation = match.match === "duplicate"
        ? "More than one rate matches this brand and size. Choose the correct rate."
        : "No approved rate matches this brand and size. Add a rate or choose a matching brand.";
    }

    if (!match.rate || !match.rate.approved) return result;
    const problems = [];
    const missing = [];

    if (config.soldFormulaEnabled) {
      if (cleanNumber(read.ob) === null || cleanNumber(read.cb) === null) {
        if (cleanNumber(read.sold) !== null) missing.push("Opening or closing balance is missing.");
      } else if (cleanNumber(read.sold) === null) {
        missing.push("The handwritten sold quantity needs review.");
      } else if (result.calculatedSold !== cleanNumber(read.sold)) {
        problems.push(`The balance figures give ${result.calculatedSold} sold; the register says ${cleanNumber(read.sold)}.`);
      }
    }
    if (config.amountFormulaEnabled) {
      const sold = cleanNumber(read.sold);
      const hasAmount = read.amount !== null && read.amount !== "";
      if ((sold !== null && sold !== 0 && !hasAmount) || (sold === null && hasAmount)) {
        missing.push("Sold quantity or amount is missing.");
      } else if (sold !== null && hasAmount && result.expectedAmount !== null) {
        const recorded = toMinorUnits(read.amount);
        const expected = toMinorUnits(result.expectedAmount);
        if (recorded === null) missing.push("The written amount needs review.");
        else {
          result.difference = fromMinorUnits(recorded - expected);
          if (recorded !== expected) problems.push(`The register shows INR ${fromMinorUnits(recorded)}; the expected amount is INR ${result.expectedAmount}.`);
        }
      }
    }
    if (read.rate !== null && read.rate !== "" && toMinorUnits(read.rate) !== toMinorUnits(match.rate.rate)) {
      problems.push(`The written rate (${read.rate}) differs from the approved rate (${match.rate.rate}).`);
    }
    if (!entry.confirmed) {
      result.status = "NEEDS REVIEW";
      result.explanation = problems.length
        ? "Preliminary OCR check: " + problems.join(" ") + " Confirm these handwritten values before treating the discrepancy as a register error."
        : missing.length
          ? "Confirm the handwriting before this brand can be checked. " + missing.join(" ")
          : "Preliminary OCR values match the enabled checks. Confirm the handwriting before including this brand in verified totals.";
      return result;
    }
    result.status = problems.length ? "ERROR" : missing.length ? "NEEDS REVIEW" : "CORRECT";
    result.explanation = problems.length ? problems.join(" ") : missing.length ? missing.join(" ") : "The confirmed values match the approved rate and enabled checks.";
    return result;
  } catch (error) {
    return { ...result, status: "NEEDS REVIEW", explanation: "This row could not be checked. Review it and continue with the other brands." };
  }
}

function calculateEntries(entries, rates, config = {}) {
  const rows = entries.map(entry => calculateEntry(entry, rates, config));
  const totals = rows.reduce((summary, row) => {
    if (row.status === "CORRECT") {
      summary.verifiedSales += toMinorUnits(row.expectedAmount) ?? 0n;
      summary.verifiedStock += toMinorUnits(row.stockValue) ?? 0n;
      summary.correct += 1;
    } else if (row.status === "ERROR") {
      summary.errors += 1;
      summary.unverifiedRecorded += toMinorUnits(row.amount) ?? 0n;
    } else {
      summary.needsReview += 1;
      summary.unverifiedRecorded += toMinorUnits(row.amount) ?? 0n;
    }
    return summary;
  }, { verifiedSales: 0n, verifiedStock: 0n, unverifiedRecorded: 0n, correct: 0, errors: 0, needsReview: 0 });
  return {
    rows,
    totals: {
      verifiedSales: fromMinorUnits(totals.verifiedSales),
      verifiedStock: fromMinorUnits(totals.verifiedStock),
      unverifiedRecorded: fromMinorUnits(totals.unverifiedRecorded),
      correct: totals.correct,
      errors: totals.errors,
      needsReview: totals.needsReview,
    },
  };
}

function calculateDailySummary(summary, config = {}) {
  if (!summary) return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "The page 8 cash summary was not read yet." };
  if (!config.confirmed) return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "Confirm the handwritten cash fields before checking this total." };
  if (!config.formulaEnabled) return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "The cash-summary total rule has not been confirmed." };
  const values = [];
  for (const row of summary.counterRows || []) {
    values.push(row.counter1, row.counter2);
  }
  values.push(summary.otherCash, summary.expenditure, summary.balance, summary.cash);
  let total = 0n;
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const parsed = toMinorUnits(value);
    if (parsed === null) return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "One of the cash-summary values needs review." };
    total += parsed;
  }
  const expectedTotal = fromMinorUnits(total);
  const recorded = toMinorUnits(summary.total);
  if (recorded === null) return { status: "NEEDS REVIEW", expectedTotal, difference: null, explanation: "The handwritten cash total needs review." };
  const difference = fromMinorUnits(recorded - total);
  const status = recorded === total ? "CORRECT" : "ERROR";
  return {
    status,
    expectedTotal,
    difference,
    explanation: status === "CORRECT"
      ? "The cash total matches the confirmed payment, cash, and expenditure fields."
      : `The handwritten cash total is INR ${fromMinorUnits(recorded)}; the total of the confirmed fields is INR ${expectedTotal}.`,
  };
}

module.exports = { calculateEntry, calculateEntries, calculateDailySummary, findRate, normalizeName, normalizeSize, multiplyMoney, toMinorUnits, fromMinorUnits };
