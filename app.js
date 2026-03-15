(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

  // DOM refs
  const form        = $('mortgage-form');
  const homePrice   = $('home-price');
  const downPayment = $('down-payment');
  const interestRate = $('interest-rate');
  const loanTerm    = $('loan-term');
  const loanType    = $('loan-type');
  const propertyTax = $('property-tax');
  const insurance   = $('insurance');
  const hoa         = $('hoa');
  const downPct     = $('down-payment-pct');

  // Update down-payment percentage hint
  function updateDownPct() {
    const hp = parseFloat(homePrice.value) || 0;
    const dp = parseFloat(downPayment.value) || 0;
    const pct = hp > 0 ? ((dp / hp) * 100).toFixed(1) : '0.0';
    downPct.textContent = pct + '%';
  }

  homePrice.addEventListener('input', updateDownPct);
  downPayment.addEventListener('input', updateDownPct);

  // ----- Calculation engine -----

  /**
   * Standard amortization formula.
   * M = P * [ r(1+r)^n ] / [ (1+r)^n - 1 ]
   */
  function calcMonthlyPI(principal, annualRate, termYears) {
    if (principal <= 0) return 0;
    if (annualRate <= 0) return principal / (termYears * 12);
    const r = annualRate / 100 / 12;
    const n = termYears * 12;
    return principal * (r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  }

  /**
   * Conventional PMI: estimated 0.5%-1% of loan amount per year.
   * We use a simple sliding scale based on LTV.
   * PMI applies only when LTV > 80% and is removed once LTV reaches 80%.
   */
  function calcConventionalPMI(loanAmount, homeVal) {
    const ltv = loanAmount / homeVal;
    if (ltv <= 0.80) return { monthlyPMI: 0, pmiMonths: 0 };

    // Rate: higher LTV = higher PMI rate
    let pmiRate;
    if (ltv > 0.95) pmiRate = 0.01;       // 1.0%
    else if (ltv > 0.90) pmiRate = 0.0075; // 0.75%
    else pmiRate = 0.005;                  // 0.5%

    const monthlyPMI = (loanAmount * pmiRate) / 12;

    // Estimate months until 80% LTV is reached via scheduled payments
    // (simplified: we find the month where remaining balance = 80% of home value)
    return { monthlyPMI, pmiRate, pmiMonths: 0 }; // pmiMonths calculated later
  }

  /**
   * Calculate number of months PMI applies for conventional loans.
   * PMI drops off when remaining balance <= 80% of original home value.
   */
  function calcPMIMonths(principal, annualRate, termYears, homeVal) {
    const target = homeVal * 0.80;
    if (principal <= target) return 0;
    const r = annualRate / 100 / 12;
    const n = termYears * 12;
    const monthlyPayment = calcMonthlyPI(principal, annualRate, termYears);
    let balance = principal;

    for (let m = 1; m <= n; m++) {
      const interestPart = balance * r;
      const principalPart = monthlyPayment - interestPart;
      balance -= principalPart;
      if (balance <= target) return m;
    }
    return n;
  }

  /**
   * FHA MIP:
   *   - Upfront MIP (UFMIP): 1.75% of base loan amount (usually financed into loan)
   *   - Annual MIP: 0.55% for LTV > 95%, 0.50% for LTV <= 95%
   *     (for loan terms > 15 years; simplified here)
   *   - FHA MIP does NOT drop off for loans with LTV > 90% at origination (life of loan)
   */
  function calcFHA(baseLoan, homeVal) {
    const ufmip = baseLoan * 0.0175;
    const totalLoan = baseLoan + ufmip; // UFMIP financed into loan
    const ltv = baseLoan / homeVal;
    const annualMIPRate = ltv > 0.95 ? 0.0055 : 0.005;
    const monthlyMIP = (totalLoan * annualMIPRate) / 12;
    return { ufmip, totalLoan, monthlyMIP, annualMIPRate };
  }

  /**
   * VA Funding Fee:
   *   - First use, regular military: 2.15% of loan amount (for 0-<5% down)
   *   - Funded into the loan.
   */
  function calcVA(baseLoan) {
    const fundingFee = baseLoan * 0.0215;
    const totalLoan = baseLoan + fundingFee;
    return { fundingFee, totalLoan };
  }

  // ----- Main calculate -----

  function calculate() {
    const hp   = parseFloat(homePrice.value) || 0;
    const dp   = parseFloat(downPayment.value) || 0;
    const rate = parseFloat(interestRate.value) || 0;
    const term = parseInt(loanTerm.value, 10);
    const type = loanType.value;
    const taxAnnual  = parseFloat(propertyTax.value) || 0;
    const insAnnual  = parseFloat(insurance.value) || 0;
    const hoaMonthly = parseFloat(hoa.value) || 0;

    if (hp <= 0 || dp >= hp) return;

    const baseLoan = hp - dp;
    let principal = baseLoan;
    let monthlyMortgageIns = 0;
    let upfrontFee = 0;
    let upfrontLabel = '';
    let pmiNote = '';
    let pmiLabel = 'PMI';

    if (type === 'conventional') {
      const pmi = calcConventionalPMI(baseLoan, hp);
      monthlyMortgageIns = pmi.monthlyPMI;
      if (monthlyMortgageIns > 0) {
        const pmiMonths = calcPMIMonths(baseLoan, rate, term, hp);
        pmiNote = 'PMI drops off after ~' + pmiMonths + ' months (when LTV reaches 80%)';
      }
    } else if (type === 'fha') {
      pmiLabel = 'FHA MIP';
      const fha = calcFHA(baseLoan, hp);
      principal = fha.totalLoan;
      upfrontFee = fha.ufmip;
      upfrontLabel = 'FHA Upfront MIP (1.75%)';
      monthlyMortgageIns = fha.monthlyMIP;
      pmiNote = 'FHA MIP is for the life of the loan when LTV > 90% at origination';
    } else if (type === 'va') {
      pmiLabel = 'VA Fee';
      const va = calcVA(baseLoan);
      principal = va.totalLoan;
      upfrontFee = va.fundingFee;
      upfrontLabel = 'VA Funding Fee (2.15%)';
      monthlyMortgageIns = 0; // VA has no monthly MI
      pmiNote = 'VA loans do not require monthly mortgage insurance';
    }

    const monthlyPI  = calcMonthlyPI(principal, rate, term);
    const monthlyTax = taxAnnual / 12;
    const monthlyIns = insAnnual / 12;
    const totalMonthly = monthlyPI + monthlyMortgageIns + monthlyTax + monthlyIns + hoaMonthly;

    const totalPayments = monthlyPI * term * 12;
    const totalInterest = totalPayments - principal;
    const totalCost = totalPayments + (monthlyMortgageIns * term * 12) + taxAnnual * term + insAnnual * term + hoaMonthly * term * 12;

    // Render results
    $('res-pi').textContent        = fmt(monthlyPI);
    $('res-pmi-label').textContent  = pmiLabel;
    $('res-pmi').textContent        = fmt(monthlyMortgageIns);
    $('res-tax').textContent        = fmt(monthlyTax);
    $('res-insurance').textContent  = fmt(monthlyIns);
    $('res-hoa').textContent        = fmt(hoaMonthly);
    $('res-total').textContent      = fmt(totalMonthly);

    $('res-loan-amount').textContent    = fmt(principal);
    $('res-total-interest').textContent = fmt(totalInterest);
    $('res-total-cost').textContent     = fmt(totalCost);

    // Upfront fee card
    const upfrontCard = $('upfront-card');
    if (upfrontFee > 0) {
      $('res-upfront-label').textContent = upfrontLabel;
      $('res-upfront').textContent = fmt(upfrontFee);
      upfrontCard.style.display = '';
    } else {
      upfrontCard.style.display = 'none';
    }

    // PMI note card
    const pmiNoteCard = $('pmi-note-card');
    if (pmiNote) {
      $('res-pmi-note').textContent = pmiNote;
      pmiNoteCard.style.display = '';
    } else {
      pmiNoteCard.style.display = 'none';
    }

    // Show results section
    $('results').classList.remove('hidden');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    calculate();
  });

  // Auto-calculate on load
  calculate();
})();
