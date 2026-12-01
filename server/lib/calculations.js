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
  name = name.replace(/\d{2,4}ML$/, "");
  name = name.replace(/\b(?:Q|P|N|D|L|TIN|JM|150|2L)\s*$/, "").trim();
  name = name.replace(/\s+/g, "");
  const aliases = {
    BRITISH: "BRITISHEMPIRE",
    BUDMANGUM: "BUDMAG",
    BUDWISERMAG: "BUDMAG",
    BUDWISERPRE: "BUDPRE",
    MANSIONHOUSE: "MH",
    HENKENS: "HEINEKEN",
    OLDADMIRAL: "OLDADM",
    KFLAGAR: "KFLAGER",
    KFSTROM: "KFSTORM",
    KHAJURA: "KARJURA",
    MMGAPPLE: "MM",
    MMLEMONJAMUN: "MMJAMUNVODKA",
    MHOUSEORANGE: "MHORANGE",
    ICONIQWHITE: "ICONIQ",
    SILVERSTRIPS: "SILVER",
    OCELE: "OCELE",
    OC: "OCELE",
    KYRA: "KYRARED",
    ROYALCHALLENGE: "ROYALCHABLENDED",
    "8PM": "8PMRESERVE",
    MC: "MCWH",
    TEACHERSHIGHLAND: "TEACHERS",
    TEACHERS50YEARS: "TEACHERS50",
    TEACHERS12YEARS: "TEACHERS12Y",
    "100PIPERS8YEARS": "100PIPERS",
    SMRINOFFORANGE: "SMIRNOFFORANGE",
    SMRINOFF: "SMIRNOFF",
    SMIRNOFFPLAIN: "SMIRNOFF",
  };
  return aliases[name] || name;
}

function normalizeSize(value) {
  const text = String(value ?? "").toUpperCase().replace(/\s/g, "");
  const aliases = { Q: "750ML", QUART: "750ML", P: "375ML", N: "180ML", D: "90ML", L: "1000ML", TIN: "500ML" };
  return aliases[text] ?? text;
}

function literalName(value) {
  return String(value ?? "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, "").trim();
}

function splitEmbeddedSize(brand, size) {
  const explicitSize = normalizeSize(size);
  const mlMatch = String(brand ?? "").trim().match(/(?:\s+|-)(\d{2,4})\s*ML$/i);
  if (mlMatch) {
    const embeddedSize = mlMatch[1] + "ML";
    return {
      brand: String(brand).trim().slice(0, mlMatch.index).trim(),
      size: embeddedSize,
      conflictingSize: Boolean(explicitSize && explicitSize !== embeddedSize),
    };
  }
  const match = String(brand ?? "").trim().match(/(?:\s+|-)(TIN|Q|P|N|D|L)$/i);
  if (!match) return { brand: String(brand ?? ""), size: explicitSize };
  const embeddedSize = normalizeSize(match[1]);
  return {
    brand: String(brand).trim().slice(0, match.index).trim(),
    size: explicitSize || embeddedSize,
    conflictingSize: Boolean(explicitSize && explicitSize !== embeddedSize),
  };
}

function editDistance(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function rateSuggestions(brand, size, rates) {
  const normalizedBrand = normalizeName(brand);
  const selectedSize = normalizeSize(size);
  const candidates = rates.map(rate => ({
    name: rate.name,
    size: rate.size,
    rate: String(rate.rate),
    distance: editDistance(normalizedBrand, normalizeName(rate.name)),
    normalizedRateName: normalizeName(rate.name),
  })).filter(rate => !selectedSize || normalizeSize(rate.size) === selectedSize)
    .filter(rate => rate.distance <= (normalizedBrand.length >= 6 ? 3 : 1) ||
      (normalizedBrand.length >= 4 && (rate.normalizedRateName.startsWith(normalizedBrand) || normalizedBrand.startsWith(rate.normalizedRateName))))
    .sort((left, right) => left.distance - right.distance || left.name.localeCompare(right.name));
  const unique = new Map();
  for (const candidate of candidates) {
    const key = literalName(candidate.name) + "|" + normalizeSize(candidate.size);
    if (!unique.has(key)) unique.set(key, candidate);
  }
  return Array.from(unique.values()).slice(0, 4).map(({ name, size: rateSize, rate }) => ({ name, size: rateSize, rate }));
}

function findRate(entry, rates) {
  const selectedRateId = cleanNumber(entry.corrected?.rateItemId ?? entry.rateItemId);
  if (selectedRateId !== null) {
    const selectedRate = rates.find(rate => Number(rate.id) === selectedRateId);
    if (selectedRate) return { rate: selectedRate, match: "manual" };
  }
  const explicitSize = entry.corrected?.size ?? entry.size;
  const usesSectionSize = (explicitSize == null || explicitSize === "") && Boolean(entry.sectionSize);
  const split = splitEmbeddedSize(entry.corrected?.brand ?? entry.brand, usesSectionSize ? entry.sectionSize : explicitSize);
  const brand = normalizeName(split.brand);
  const size = split.size;
  const usedBrandAlias = brand !== literalName(split.brand);
  if (split.conflictingSize) return { rate: null, match: "size_conflict", normalizedBrand: split.brand, normalizedSize: size, candidates: rateSuggestions(split.brand, size, rates) };
  const exact = rates.filter(rate => normalizeSize(rate.size) === size && normalizeName(rate.name) === brand);
  if (exact.length === 1) return { rate: exact[0], match: usesSectionSize ? "section_size" : "exact", normalizedBrand: split.brand, normalizedSize: size, usedBrandAlias, usedSectionSize: usesSectionSize };
  if (exact.length > 1) return { rate: null, match: "duplicate", candidates: exact.map(rate => ({ name: rate.name, size: rate.size, rate: String(rate.rate) })) };

  if (!size) {
    const literal = rates.filter(rate => literalName(rate.name) === literalName(split.brand));
    if (literal.length === 1) return { rate: literal[0], match: "exact_brand", normalizedBrand: split.brand, normalizedSize: normalizeSize(literal[0].size), usedSectionSize: false };
    const sameBrand = rates.filter(rate => normalizeName(rate.name) === brand);
    if (sameBrand.length === 1) return { rate: sameBrand[0], match: "unique_brand", normalizedBrand: split.brand, normalizedSize: normalizeSize(sameBrand[0].size), usedBrandAlias, usedSectionSize: false };
    if (sameBrand.length > 1) return { rate: null, match: "size_missing", candidates: sameBrand.map(rate => ({ name: rate.name, size: rate.size, rate: String(rate.rate) })) };
  }

  const candidates = rateSuggestions(split.brand, size, rates);
  if (candidates.length === 1 && editDistance(brand, normalizeName(candidates[0].name)) <= 2) {
    const candidate = candidates[0];
    const exactCandidate = rates.filter(rate => rate.name === candidate.name && normalizeSize(rate.size) === normalizeSize(candidate.size));
    if (exactCandidate.length === 1) {
      return {
        rate: exactCandidate[0], match: "fuzzy_unique", normalizedBrand: split.brand,
        normalizedSize: size, usedBrandAlias: false, usedFuzzyMatch: true,
      };
    }
  }
  return { rate: null, match: "missing", normalizedBrand: split.brand, normalizedSize: size, candidates };
}

function calculateEntry(entry, rates, config = {}) {
  const read = { ...entry, ...(entry.corrected ?? {}) };
  const notes = Array.isArray(entry.reviewNotes) ? entry.reviewNotes.filter(Boolean) : [];
  const hasBrandNote = !entry.confirmed && notes.some(note => /brand name includes|brand.*(?:note|unclear)|sub.?brand/i.test(String(note)));
  const result = {
    ...entry,
    ...read,
    corrected: entry.corrected ?? null,
    rateCandidates: [],
    matchedRateSize: null,
    governmentRate: null,
    rateUsed: null,
    rateStatus: "NEEDS INPUT",
    availableStock: null,
    calculatedSold: null,
    calculatedClosing: null,
    expectedAmount: null,
    stockValue: null,
    difference: null,
    status: "NEEDS REVIEW",
    preliminaryStatus: "NEEDS REVIEW",
    automaticStatus: "NEEDS INPUT",
    explanation: "The row needs a readable brand, size, and approved government rate before it can be checked.",
  };

  try {
    const opening = cleanNumber(read.ob);
    const received = cleanNumber(read.rb ?? 0);
    const closing = cleanNumber(read.cb);
    if (opening !== null && received !== null) result.availableStock = opening + received;
    if (config.soldFormulaEnabled && opening !== null && received !== null && closing !== null) {
      result.calculatedSold = opening + received - closing;
    }
    const writtenSold = cleanNumber(read.sold);
    const soldForClosing = writtenSold ?? (result.calculatedSold !== null && result.calculatedSold >= 0 ? result.calculatedSold : null);
    if (config.soldFormulaEnabled && opening !== null && received !== null && soldForClosing !== null) {
      result.calculatedClosing = opening + received - soldForClosing;
    }

    const quantityForAmount = writtenSold ?? (result.calculatedSold !== null && result.calculatedSold >= 0 ? result.calculatedSold : null);
    const match = findRate(read, rates);
    if (match.normalizedBrand) result.brand = match.normalizedBrand;
    const approvedRate = match.rate?.approved ? String(match.rate.rate) : null;
    const writtenRate = cleanNumber(read.rate);
    const hasSales = quantityForAmount !== null && quantityForAmount > 0;
    const deferRateMismatch = Boolean(hasBrandNote && hasSales && match.rate?.approved && writtenRate !== null &&
      toMinorUnits(writtenRate) !== toMinorUnits(match.rate.rate));
    const calculationRate = deferRateMismatch
      ? String(writtenRate)
      : match.rate ? approvedRate : (writtenRate === null ? null : String(writtenRate));
    result.rateStatus = deferRateMismatch ? "NEEDS INPUT" : quantityForAmount === 0
      ? approvedRate ? "MATCH" : "NOT NEEDED FOR SALES"
      : approvedRate ? "MATCH" : match.rate && !match.rate.approved ? "NEEDS INPUT" : writtenRate !== null ? "NEEDS REVIEW" : "NEEDS INPUT";
    result.rateUsed = calculationRate;
    if (config.amountFormulaEnabled && quantityForAmount === 0) result.expectedAmount = "0.00";
    else if (config.amountFormulaEnabled && quantityForAmount !== null && calculationRate !== null) {
      result.expectedAmount = multiplyMoney(calculationRate, quantityForAmount);
    }
    if (match.rate) {
      result.governmentRate = String(match.rate.rate);
      result.matchedRateSize = match.normalizedSize || normalizeSize(match.rate.size);
      if (read.size == null || read.size === "") result.matchedRateSize = normalizeSize(match.rate.size);
      const matchNotes = [];
      if (match.usedBrandAlias) matchNotes.push("The register label was matched to the approved rate entry “" + match.rate.name + "”.");
      if (match.usedFuzzyMatch) matchNotes.push("The OCR brand differs slightly from the only approved rate entry for this size: “" + match.rate.name + "”.");
      if (match.usedSectionSize) matchNotes.push("The size was read from the page 8 beer/TIN section (" + match.rate.size + ").");
      if (match.match === "exact_brand" || match.match === "unique_brand") {
        matchNotes.push(match.match === "exact_brand"
          ? "The page has no separate size value; the exact brand entry in the approved rate list uses " + match.rate.size + "."
          : "The page has no separate size value; only one approved rate entry matches this brand (" + match.rate.size + ").");
      }
      result.rateMatchNote = matchNotes.join(" ") || null;
      if (match.rate.approved) {
        if (deferRateMismatch) {
          result.rateCandidates = [{ name: match.rate.name, size: match.rate.size, rate: String(match.rate.rate) }];
          result.rateMatchNote = `The handwritten brand note may identify a different sub-brand. The approved ${match.rate.name} rate is INR ${match.rate.rate}, but the page shows INR ${writtenRate}; the written rate is used only to check this line's multiplication. Confirm the exact brand before the government-rate check.`;
          if (config.stockValueEnabled && closing !== null) {
            result.stockValue = multiplyMoney(writtenRate, read.cb);
            result.stockValueRateSource = "written rate";
          }
        } else if (config.stockValueEnabled && closing !== null) {
          result.stockValue = multiplyMoney(match.rate.rate, read.cb);
        }
      }
    } else {
      result.rateCandidates = match.candidates || [];
      if (writtenRate !== null) {
        result.rateMatchNote = "No approved government-rate entry matched this brand and size; the handwritten rate is used only to check Sold × rate.";
      }
      if (config.stockValueEnabled && closing !== null && calculationRate !== null) {
        result.stockValue = multiplyMoney(calculationRate, read.cb);
        result.stockValueRateSource = "written rate";
      }
    }

    const problems = [];
    const missing = [];

    if (!match.rate && hasSales) {
      if (match.match === "size_conflict") {
        missing.push("The brand text and size field disagree. Check the size written on this line.");
      } else if (match.match === "size_missing") {
        missing.push("This brand has multiple approved rates. The register did not provide a clear size; choose the matching size.");
      } else if (writtenRate !== null) {
        missing.push("No approved government rate matches this brand and size. The handwritten rate was used only to check Sold × rate; choose the correct approved product before confirming.");
      } else if (result.rateCandidates.length) {
        missing.push("The handwritten brand or size does not exactly match an approved rate. Possible rate entries are shown; choose the correct product.");
      } else {
        missing.push("No approved rate entry matches this brand and size. Check the brand spelling and size against the page.");
      }
    } else if (match.rate && !match.rate.approved && hasSales) {
      missing.push("This rate workbook row has not been approved.");
    } else if (deferRateMismatch) {
      missing.push("Confirm the handwritten sub-brand: its rate differs from the approved candidate, so the line amount can be checked but the government-rate check is awaiting product confirmation.");
    }

    if (config.soldFormulaEnabled) {
      if (result.calculatedSold === null) {
        if (writtenSold !== null) missing.push("OB, RB, or CB could not be read; enter the unclear stock value.");
      } else if (result.calculatedSold < 0) {
        problems.push(`CB is ${Math.abs(result.calculatedSold)} unit(s) higher than OB + RB. Check the opening, received, and closing stock values.`);
      } else if (writtenSold !== null && result.calculatedSold !== writtenSold) {
        problems.push(`With written Sold ${writtenSold}, CB should be ${result.calculatedClosing} (OB + RB − Sold), but the register shows CB ${closing}; the stock figures instead imply Sold ${result.calculatedSold}.`);
      }
    }
    if (config.amountFormulaEnabled) {
      const sold = writtenSold ?? (result.calculatedSold !== null && result.calculatedSold >= 0 ? result.calculatedSold : null);
      const hasAmount = read.amount !== null && read.amount !== "";
      if (sold !== null && sold !== 0 && !hasAmount) {
        missing.push("Sold or Amount could not be read; enter the unclear value.");
      } else if (sold === 0 && hasAmount) {
        const recorded = toMinorUnits(read.amount);
        if (recorded === null) missing.push("Amount could not be read; enter the handwritten amount.");
        else if (recorded !== 0n) problems.push("OB + RB equals CB, so nothing was sold and the expected amount is INR 0.00; the register records INR " + fromMinorUnits(recorded) + ".");
      } else if (sold !== null && sold > 0 && hasAmount && result.expectedAmount !== null) {
        const recorded = toMinorUnits(read.amount);
        const expected = toMinorUnits(result.expectedAmount);
        if (recorded === null) missing.push("Amount could not be read; enter the handwritten amount.");
        else {
          result.difference = fromMinorUnits(recorded - expected);
          if (recorded !== expected) problems.push(`The register shows INR ${fromMinorUnits(recorded)}; the expected amount is INR ${result.expectedAmount}.`);
        }
      }
    }
    const hasWrittenRate = read.rate !== null && read.rate !== undefined && read.rate !== "";
    const stockImpliedSold = result.calculatedSold;
    const rateIsRelevantToSales = (writtenSold ?? stockImpliedSold ?? 0) > 0;
    if (hasWrittenRate && rateIsRelevantToSales && match.rate && !deferRateMismatch && toMinorUnits(read.rate) !== toMinorUnits(match.rate.rate)) {
      problems.push(`The written rate (${read.rate}) differs from the approved rate (${match.rate.rate}).`);
    }
    const hasEnabledCheck = config.soldFormulaEnabled || config.amountFormulaEnabled || hasWrittenRate;
    const hasCheckableValues = (config.soldFormulaEnabled && result.calculatedSold !== null) ||
      (config.amountFormulaEnabled && result.expectedAmount !== null && (read.amount !== null && read.amount !== "" || result.calculatedSold === 0)) ||
      hasWrittenRate;
    if (!missing.length && (!hasEnabledCheck || !hasCheckableValues)) missing.push("There are not enough readable values to run an enabled calculation.");
    const confidence = Number(entry.confidence);
    const stockCanConfirmNoSale = result.calculatedSold === 0 && opening !== null && received !== null && closing !== null;
    const readingAffectsCheck = !stockCanConfirmNoSale;
    const uncertainReading = !entry.confirmed && readingAffectsCheck && (notes.length > 0 || (Number.isFinite(confidence) && confidence > 0 && confidence < 0.65));
    if (!problems.length && !missing.length && uncertainReading) {
      missing.push("The handwriting reading is uncertain; please check the values against the page.");
    }
    if (!entry.confirmed) {
      result.status = "NEEDS REVIEW";
      result.preliminaryStatus = problems.length ? "POSSIBLE ERROR" : missing.length ? "NEEDS REVIEW" : "PRELIMINARY MATCH";
      result.automaticStatus = problems.length ? "MISMATCH" : missing.length ? "NEEDS INPUT" : "MATCH";
      result.explanation = problems.length
        ? problems.join(" ") + (notes.length ? " Please check the listed handwriting notes before correcting the register." : " Check the written values against the page; the arithmetic mismatch is automatic.")
        : missing.length
          ? missing.join(" ") + (notes.length ? " Reading note: " + notes.join("; ") : "") + (result.rateCandidates.length ? " Possible approved rates: " + result.rateCandidates.map(rate => rate.name + " · " + rate.size + " · INR " + rate.rate).join("; ") + "." : "")
      : result.rateStatus === "MATCH"
        ? "MATCH"
        : result.rateStatus === "NOT NEEDED FOR SALES"
          ? "No sale was made; the sales amount is 0.00."
          : "The stock and sales arithmetic match using the handwritten rate; the approved rate match is still unverified.";
      return result;
    }
    result.status = problems.length ? "ERROR" : missing.length ? "NEEDS REVIEW" : "CORRECT";
    result.preliminaryStatus = result.status;
    result.automaticStatus = problems.length ? "MISMATCH" : missing.length ? "NEEDS INPUT" : "MATCH";
    result.explanation = problems.length ? problems.join(" ") : missing.length ? missing.join(" ") + (result.rateCandidates.length ? " Possible approved rates: " + result.rateCandidates.map(rate => rate.name + " · " + rate.size + " · INR " + rate.rate).join("; ") + "." : "") : result.rateStatus === "MATCH" ? "MATCH" : result.rateStatus === "NOT NEEDED FOR SALES" ? "No sale was made; the sales amount is 0.00." : "The stock and sales arithmetic match using the handwritten rate; the approved rate match is still unverified.";
    return result;
  } catch (error) {
    return { ...result, status: "NEEDS REVIEW", preliminaryStatus: "NEEDS REVIEW", explanation: "This row could not be checked. Review it and continue with the other brands." };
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
  if (!config.formulaEnabled) return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "The cash-summary total rule has not been confirmed." };
  const requiredTypes = ["phonepe", "paytm", "bharathpay", "swipecard"];
  const normalizedType = value => {
    const type = String(value ?? "").toLowerCase().replace(/[^a-z]/g, "");
    return ({ phonepay: "phonepe", bharatpay: "bharathpay" })[type] || type;
  };
  const counterRows = summary.counterRows || [];
  const readingNotes = Array.isArray(summary.reviewNotes) ? [...summary.reviewNotes] : [];
  const confidence = Number(summary.confidence);
  const recognizedValues = [summary.otherCash, summary.expenditure, summary.balance, summary.cash, summary.total, ...counterRows.flatMap(row => [row.counter1, row.counter2])];
  let uncertainReading = !config.confirmed && (
    readingNotes.length > 0 ||
    (Number.isFinite(confidence) && confidence > 0 && confidence < 0.65) ||
    (confidence === 0 && recognizedValues.every(value => value == null || value === ""))
  );
  for (const row of counterRows) readingNotes.push(...(Array.isArray(row.reviewNotes) ? row.reviewNotes : []));
  if (!config.confirmed && readingNotes.length) uncertainReading = true;
  for (const row of counterRows) {
    const rowConfidence = Number(row.confidence);
    if (!config.confirmed && Number.isFinite(rowConfidence) && rowConfidence > 0 && rowConfidence < 0.65) uncertainReading = true;
  }
  const unclear = [];
  const values = [];
  let blankCellsTreatedAsZero = false;
  const addValue = (value, label) => {
    if (value === null || value === undefined || value === "") {
      if (uncertainReading) unclear.push(label);
      else blankCellsTreatedAsZero = true;
      values.push("0");
      return;
    }
    values.push(value);
  };
  for (const paymentType of requiredTypes) {
    const matchingRows = counterRows.filter(row => normalizedType(row.paymentType) === paymentType);
    if (matchingRows.length !== 1) {
      if (matchingRows.length > 1) {
        return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "The cash summary has duplicate " + paymentType + " rows. Check the scanned page before adding this payment type." };
      }
      if (uncertainReading) unclear.push(paymentType + " Counter 1 and Counter 2");
      else {
        blankCellsTreatedAsZero = true;
        values.push("0", "0");
      }
      continue;
    }
    const row = matchingRows[0];
    addValue(row.counter1, row.paymentType + " Counter 1");
    addValue(row.counter2, row.paymentType + " Counter 2");
  }
  for (const [label, value] of [["Other Cash", summary.otherCash], ["Expenditure", summary.expenditure], ["Balance", summary.balance], ["Cash", summary.cash]]) {
    addValue(value, label);
  }
  if (unclear.length) return {
    status: "NEEDS REVIEW", expectedTotal: null, difference: null,
    explanation: "The cash summary has unclear blank value(s): " + unclear.join(", ") + ". Enter the values that are written on the page; only clearly blank cells count as zero.",
    formula: "Counter 1 + Counter 2 for each payment type + Other Cash + Expenditure + Balance + Cash",
    readingNotes,
  };
  let total = 0n;
  for (const value of values) {
    const parsed = toMinorUnits(value);
    if (parsed === null) return { status: "NEEDS REVIEW", expectedTotal: null, difference: null, explanation: "One of the cash-summary values needs review." };
    total += parsed;
  }
  const expectedTotal = fromMinorUnits(total);
  const recorded = toMinorUnits(summary.total);
  if (recorded === null) return { status: "NEEDS REVIEW", expectedTotal, difference: null, explanation: "The handwritten TOTAL needs to be entered or read clearly." };
  const difference = fromMinorUnits(recorded - total);
  const status = recorded === total ? uncertainReading ? "NEEDS REVIEW" : "CORRECT" : "ERROR";
  return {
    status,
    expectedTotal,
    difference,
    explanation: status === "CORRECT"
      ? "The written TOTAL matches both counters for every payment type plus Other Cash, Expenditure, Balance, and Cash." + (blankCellsTreatedAsZero ? " Clearly blank cells were counted as zero." : "")
      : status === "NEEDS REVIEW"
        ? "The arithmetic matches, but the cash handwriting is marked unclear. Recheck these values: " + readingNotes.join("; ")
        : `The written TOTAL is INR ${fromMinorUnits(recorded)}; adding both counters for all payment types plus Other Cash, Expenditure, Balance, and Cash gives INR ${expectedTotal}.`,
    formula: "Counter 1 + Counter 2 for each payment type + Other Cash + Expenditure + Balance + Cash",
    readingNotes,
  };
}

module.exports = { calculateEntry, calculateEntries, calculateDailySummary, findRate, normalizeName, normalizeSize, multiplyMoney, toMinorUnits, fromMinorUnits };
