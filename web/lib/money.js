// Amounts as the phone writes, reads and sums them (app/.../domain/Money.kt and Calculator.kt).
// Amounts are whole cents. Decimals typed on the keypad are worked out exactly, as the phone's
// BigDecimal does, with BigInt: a float would make 0.1 + 0.2 a cent off now and then.

// ---- exact decimals ---------------------------------------------------------------------------

/** A decimal number: [u] × 10^-[s], [u] a BigInt, as BigDecimal's unscaled value and scale. */
class Dec {
  constructor(u, s) {
    this.u = u
    this.s = s
  }

  /** "12", "-0.5", "3.", ".25", "1e5" (as BigDecimal takes them), or null. */
  static parse(text) {
    const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text)
    if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null
    const frac = m[3] ?? ''
    const u = BigInt((m[2] || '0') + frac)
    return new Dec(m[1] === '-' ? -u : u, frac.length - Number(m[4] ?? 0))
  }

  static of(u, s = 0) {
    return new Dec(BigInt(u), s)
  }

  signum() {
    return this.u > 0n ? 1 : this.u < 0n ? -1 : 0
  }

  at(scale) {
    return scale >= this.s ? this.u * 10n ** BigInt(scale - this.s) : null
  }

  add(o) {
    const s = Math.max(this.s, o.s)
    return new Dec(this.at(s) + o.at(s), s)
  }

  sub(o) {
    const s = Math.max(this.s, o.s)
    return new Dec(this.at(s) - o.at(s), s)
  }

  mul(o) {
    return new Dec(this.u * o.u, this.s + o.s)
  }

  /** this ÷ [o] to 16 significant digits, half to even: BigDecimal's MathContext.DECIMAL64. */
  div16(o) {
    let num = this.u
    let den = o.u
    if (den < 0n) {
      num = -num
      den = -den
    }
    // num/den × 10^(o.s - this.s) is the value; first, where its leading digit is.
    const neg = num < 0n
    const a = neg ? -num : num
    if (a === 0n) return new Dec(0n, 0)
    let lead
    if (a >= den) {
      lead = (a / den).toString().length - 1
    } else {
      lead = 0
      while (a * 10n ** BigInt(-lead) < den) lead--
    }
    const scale = 15 - lead // digits kept after the point of num/den, for 16 in all
    const n = scale >= 0 ? a * 10n ** BigInt(scale) : a
    const d = scale >= 0 ? den : den * 10n ** BigInt(-scale)
    let q = n / d
    const r = n - q * d
    if (r * 2n > d || (r * 2n === d && q % 2n === 1n)) q += 1n
    return new Dec(neg ? -q : q, scale + o.s - this.s)
  }

  /** To [scale] places, half away from zero: setScale(scale, HALF_UP). */
  rounded(scale) {
    if (scale >= this.s) return new Dec(this.at(scale), scale)
    const p = 10n ** BigInt(this.s - scale)
    const neg = this.u < 0n
    const a = neg ? -this.u : this.u
    let q = a / p
    if ((a % p) * 2n >= p) q += 1n
    return new Dec(neg ? -q : q, scale)
  }

  stripped() {
    let { u, s } = this
    if (u === 0n) return new Dec(0n, 0)
    while (u % 10n === 0n) {
      u /= 10n
      s--
    }
    return new Dec(u, s)
  }

  /** Digits before the point, as precision() - scale() counts them. */
  wholeDigits() {
    const digits = (this.u < 0n ? -this.u : this.u).toString().length
    return digits - this.s
  }

  /** toPlainString(). */
  plain() {
    if (this.s <= 0) return (this.u * 10n ** BigInt(-this.s)).toString()
    const neg = this.u < 0n
    const t = (neg ? -this.u : this.u).toString().padStart(this.s + 1, '0')
    return (neg ? '-' : '') + t.slice(0, t.length - this.s) + '.' + t.slice(t.length - this.s)
  }
}

export { Dec }

/** [cents] as a decimal of whole units: 1250 is 12.50. */
export const fromCents = cents => new Dec(BigInt(cents), 2)

/**
 * Cents for [value], or null for a number no amount here could be: more than 18 digits either side
 * of the point (the phone's limit), or more cents than a JavaScript number holds exactly.
 */
export function centsOrNull(value) {
  if (value.s < -18 || value.s > 18 || value.wholeDigits() > 18) return null
  const cents = value.rounded(2).u
  if (cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < -BigInt(Number.MAX_SAFE_INTEGER)) return null
  return Number(cents)
}

// ---- rates ------------------------------------------------------------------------------------

/** Native cents to base cents at a rate meaning "one unit in the base": (cents × rate).roundToLong(). */
export const convert = (cents, rate) => Math.round(cents * rate)

/** [num] × [mul] ÷ [div], to the nearest whole, half away from zero, worked out exactly. */
export function scaled(num, mul, div) {
  const n = BigInt(num) * BigInt(mul)
  const d = BigInt(div)
  const neg = (n < 0n) !== (d < 0n)
  const a = n < 0n ? -n : n
  const b = d < 0n ? -d : d
  let q = a / b
  if ((a % b) * 2n >= b) q += 1n
  return Number(neg ? -q : q)
}

// ---- currencies -------------------------------------------------------------------------------

export const CURRENCIES = {
  AED: ['د.إ', 'UAE Dirham'], AMD: ['֏', 'Armenian Dram'], ANG: ['ƒ', 'Netherlands Antillean Guilder'], ARS: ['$', 'Argentine Peso'],
  AUD: ['$', 'Australian Dollar'], AWG: ['ƒ', 'Aruban Florin'], AZN: ['₼', 'Azerbaijani Manat'], BDT: ['৳', 'Bangladeshi Taka'],
  BGN: ['лв', 'Bulgarian Lev'], BHD: ['.د.ب', 'Bahraini Dinar'], BND: ['$', 'Brunei Dollar'], BOB: ['Bs', 'Bolivian Boliviano'],
  BRL: ['R$', 'Brazilian Real'], CAD: ['$', 'Canadian Dollar'], CHF: ['Fr', 'Swiss Franc'], CLP: ['$', 'Chilean Peso'],
  CNY: ['¥', 'Chinese Yuan'], COP: ['$', 'Colombian Peso'], CZK: ['Kč', 'Czech Koruna'], DKK: ['kr', 'Danish Krone'],
  EGP: ['£', 'Egyptian Pound'], EUR: ['€', 'Euro'], FJD: ['$', 'Fijian Dollar'], GBP: ['£', 'British Pound'],
  GEL: ['₾', 'Georgian Lari'], GHS: ['₵', 'Ghanaian Cedi'], HKD: ['HK$', 'Hong Kong Dollar'], HUF: ['Ft', 'Hungarian Forint'],
  IDR: ['Rp', 'Indonesian Rupiah'], ILS: ['₪', 'Israeli Shekel'], INR: ['₹', 'Indian Rupee'], ISK: ['kr', 'Icelandic Krona'],
  JOD: ['د.ا', 'Jordanian Dinar'], JPY: ['¥', 'Japanese Yen'], KES: ['KSh', 'Kenyan Shilling'], KHR: ['៛', 'Cambodian Riel'],
  KRW: ['₩', 'South Korean Won'], KWD: ['د.ك', 'Kuwaiti Dinar'], KZT: ['₸', 'Kazakhstani Tenge'], LAK: ['₭', 'Lao Kip'],
  LKR: ['Rs', 'Sri Lankan Rupee'], MAD: ['د.م.', 'Moroccan Dirham'], MMK: ['K', 'Myanmar Kyat'], MNT: ['₮', 'Mongolian Tugrik'],
  MOP: ['P', 'Macanese Pataca'], MXN: ['$', 'Mexican Peso'], MYR: ['RM', 'Malaysian Ringgit'], NGN: ['₦', 'Nigerian Naira'],
  NOK: ['kr', 'Norwegian Krone'], NPR: ['Rs', 'Nepalese Rupee'], NZD: ['$', 'New Zealand Dollar'], OMR: ['ر.ع.', 'Omani Rial'],
  PEN: ['S/', 'Peruvian Sol'], PHP: ['₱', 'Philippine Peso'], PKR: ['Rs', 'Pakistani Rupee'], PLN: ['zł', 'Polish Zloty'],
  QAR: ['ر.ق', 'Qatari Riyal'], RON: ['lei', 'Romanian Leu'], RSD: ['дин', 'Serbian Dinar'], RUB: ['₽', 'Russian Ruble'],
  SAR: ['﷼', 'Saudi Riyal'], SEK: ['kr', 'Swedish Krona'], SGD: ['$', 'Singapore Dollar'], THB: ['฿', 'Thai Baht'],
  TRY: ['₺', 'Turkish Lira'], TWD: ['NT$', 'New Taiwan Dollar'], TZS: ['TSh', 'Tanzanian Shilling'], UAH: ['₴', 'Ukrainian Hryvnia'],
  UGX: ['USh', 'Ugandan Shilling'], USD: ['$', 'US Dollar'], UYU: ['$', 'Uruguayan Peso'], UZS: ['soʻm', 'Uzbekistani Som'],
  VND: ['₫', 'Vietnamese Dong'], XAF: ['FCFA', 'Central African Franc'], XOF: ['CFA', 'West African Franc'], ZAR: ['R', 'South African Rand']
}

export const currencySymbol = code => CURRENCIES[code]?.[0] ?? code
export const currencyName = code => CURRENCIES[code]?.[1] ?? code

// ISO 4217's currencies without cents, as java.util.Currency has them.
const WHOLE = new Set(['BIF', 'BYR', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
export const wholeUnits = code => WHOLE.has(code)

/** A flag from the code's country letters, as the phone's currency list shows; EUR's is the EU's. */
export function flag(code) {
  const c = String(code).slice(0, 2)
  if (!/^[A-Z]{2}$/.test(c)) return '💱'
  return String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65, 0x1f1e6 + c.charCodeAt(1) - 65)
}

// ---- formats ----------------------------------------------------------------------------------

/** The browser's own marks, standing in for the phone's locale under Separators: Adaptive. */
function localMarks() {
  try {
    const parts = new Intl.NumberFormat(undefined, { useGrouping: true }).formatToParts(1234567.5)
    return { group: parts.find(p => p.type === 'group')?.value ?? ',', decimal: parts.find(p => p.type === 'decimal')?.value ?? '.' }
  } catch {
    return { group: ',', decimal: '.' }
  }
}

/** Settings' Separators (0 "$1,000.01", 1 "$1.000,01", 2 Adaptive) and Decimal places (0 Adaptive, 1 One, 2 Two). */
export function moneyFormat(separators = 1, decimals = 0) {
  const marks = separators === 0 ? { group: ',', decimal: '.' } : separators === 2 ? localMarks() : { group: '.', decimal: ',' }
  return { ...marks, decimals }
}

const pad2 = n => String(n).padStart(2, '0')

/** Without a sign or symbol: "1.234,5". */
export function digits(cents, f) {
  const value = Math.abs(cents)
  const whole = Math.floor(value / 100)
  const fraction = value % 100
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, f.group)
  let text
  if (f.decimals === 2) text = pad2(fraction)
  else if (f.decimals === 1) text = fraction % 10 === 0 ? String(fraction / 10) : pad2(fraction)
  else text = fraction === 0 ? '' : fraction % 10 === 0 ? String(fraction / 10) : pad2(fraction)
  return text === '' ? grouped : grouped + f.decimal + text
}

/** "$1.234,5", "-$12". A zero never carries a sign. */
export const money = (cents, symbol, f) => (cents < 0 ? '-' : '') + symbol + digits(cents, f)

/** "+$12" or "-$12", as on bill rows. */
export const signed = (cents, symbol, f) => (cents > 0 ? '+' : cents < 0 ? '-' : '') + symbol + digits(cents, f)

/** "-1.234,5": no symbol. */
export const plain = (cents, f) => (cents < 0 ? '-' : '') + digits(cents, f)

const THOUSANDS = /^[+-]?\d{1,3}(?:[.,]\d{3}){2,}$/
const EITHER = /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/

/**
 * Money.parse: "1234.5", "1234,5", "1.234,50", "1,234.50", "1.234.567" into cents, or null. One mark
 * once before exactly three digits reads as thousands when [decimalMark] is the other mark, or in a
 * currency without cents.
 */
export function parseMoney(text, decimalMark = null, whole = false) {
  const cleaned = String(text).trim().replace(/[  ]/g, '')
  if (!cleaned) return null
  if (EITHER.test(cleaned) && (whole || (decimalMark !== null && !cleaned.includes(decimalMark)))) {
    const d = Dec.parse(cleaned.replace(/[.,]/g, ''))
    return d ? centsOrNull(d) : null
  }
  const lastDot = cleaned.lastIndexOf('.')
  const lastComma = cleaned.lastIndexOf(',')
  let normalized
  if (lastDot >= 0 && lastComma >= 0) {
    const commaDecimal = lastComma > lastDot
    normalized = cleaned.split(commaDecimal ? '.' : ',').join('').split(commaDecimal ? ',' : '.').join('.')
  } else if (THOUSANDS.test(cleaned)) {
    normalized = cleaned.replace(/[.,]/g, '')
  } else if (lastComma >= 0) {
    normalized = cleaned.replace(/,/g, '.')
  } else {
    normalized = cleaned
  }
  const d = Dec.parse(normalized)
  return d ? centsOrNull(d) : null
}

// ---- the keypad's sums ------------------------------------------------------------------------

const OPERATORS = '+-×÷'
export const isOperator = c => OPERATORS.includes(c)
export const hasPendingSum = text => [...text.slice(1)].some(isOperator)

const lastNumber = text => {
  let i = text.length
  while (i > 0 && !isOperator(text[i - 1])) i--
  return text.slice(i)
}

function appendDigit(text, digit) {
  const number = lastNumber(text)
  const dot = number.indexOf('.')
  if (dot >= 0 && number.length - dot - 1 >= 2) return text
  if ((dot >= 0 ? number.slice(0, dot) : number).length >= 12) return text
  return text + digit
}

function appendPoint(text) {
  const number = lastNumber(text)
  if (number.includes('.')) return text
  return number === '' ? text + '0.' : text + '.'
}

function appendOperator(text, op) {
  if (text === '') return '0' + op
  const last = text[text.length - 1]
  if (isOperator(last) || last === '.') return text.slice(0, -1) + op
  return text + op
}

/** One keypad press: a digit, '.', or one of + - × ÷. */
export function press(text, key) {
  const current = text === '0' ? '' : text
  let next
  if (key >= '0' && key <= '9' && key.length === 1) next = appendDigit(current, key)
  else if (key === '.') next = appendPoint(current)
  else if (isOperator(key)) next = appendOperator(current, key)
  else next = text
  return next || '0'
}

export const backspace = text => text.slice(0, -1) || '0'

/** The sum worked out with × and ÷ first, to two places, or null (a division by zero). */
export function evaluate(text) {
  let end = text.length
  while (end > 0 && (isOperator(text[end - 1]) || text[end - 1] === '.')) end--
  const trimmed = text.slice(0, end)
  if (!trimmed) return Dec.of(0)
  const numbers = []
  const ops = []
  let token = ''
  for (const c of trimmed) {
    if (isOperator(c) && token !== '') {
      const n = Dec.parse(token)
      if (!n) return null
      numbers.push(n)
      ops.push(c)
      token = ''
    } else {
      token += c
    }
  }
  const lastToken = Dec.parse(token)
  if (!lastToken) return null
  numbers.push(lastToken)
  const terms = [numbers[0]]
  const additive = []
  for (let i = 0; i < ops.length; i++) {
    const next = numbers[i + 1]
    const op = ops[i]
    if (op === '×') terms[terms.length - 1] = terms[terms.length - 1].mul(next)
    else if (op === '÷') {
      if (next.signum() === 0) return null
      terms[terms.length - 1] = terms[terms.length - 1].div16(next)
    } else {
      additive.push(op)
      terms.push(next)
    }
  }
  let total = terms[0]
  additive.forEach((op, i) => {
    total = op === '+' ? total.add(terms[i + 1]) : total.sub(terms[i + 1])
  })
  return total.rounded(2)
}

/** The result in cents, or null: no result, or more than an amount can hold. */
export const sumCents = text => {
  const v = evaluate(text)
  return v ? centsOrNull(v) : null
}

/** "1234.5+6789" as "1.234,5+6.789": each number grouped, the decimal mark swapped. */
export function display(text, group, decimal) {
  let shown = ''
  let number = ''
  const flush = () => {
    const dot = number.indexOf('.')
    const whole = dot >= 0 ? number.slice(0, dot) : number
    shown += whole.replace(/\B(?=(\d{3})+(?!\d))/g, group)
    if (dot >= 0) shown += decimal + number.slice(dot + 1)
    number = ''
  }
  for (const c of text) {
    if (isOperator(c)) {
      flush()
      shown += c
    } else {
      number += c
    }
  }
  flush()
  return shown
}

/** A value as the keypad holds it: "12.5", "1000". */
export const keypadText = value => value.stripped().plain()

/** An amount in cents as the keypad holds it. */
export const centsText = cents => keypadText(fromCents(cents))

/** One decimal place, a trailing zero dropped: "15%", "34.9%". */
export function percent(value) {
  return `${Math.round(value * 10) / 10}%`
}
