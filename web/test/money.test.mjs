// Money as the phone writes, reads and sums it: the cases of the app's DomainTest, run on the page's
// port (lib/money.js).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backspace, centsOrNull, convert, display, evaluate, hasPendingSum, keypadText, moneyFormat, money, parseMoney, percent, press, scaled, signed, sumCents, wholeUnits } from '../lib/money.js'

const DOT_COMMA = moneyFormat(1, 0)

test('adaptive formatting trims trailing zeros', () => {
  assert.equal(money(1234567, '$', DOT_COMMA), '$12.345,67')
  assert.equal(money(987650, '$', DOT_COMMA), '$9.876,5')
  assert.equal(money(100000, '$', DOT_COMMA), '$1.000')
  assert.equal(money(-32145, '$', DOT_COMMA), '-$321,45')
  assert.equal(money(0, '$', DOT_COMMA), '$0')
  assert.equal(money(670026500, '₫', DOT_COMMA), '₫6.700.265')
  assert.equal(signed(65000, '$', DOT_COMMA), '+$650')
  assert.equal(signed(0, '$', DOT_COMMA), '$0')
})

test('fixed decimals and separators', () => {
  assert.equal(money(100010, '$', moneyFormat(0, 2)), '$1,000.10')
  const one = moneyFormat(0, 1)
  assert.equal(money(380, '$', one), '$3.8')
  assert.equal(money(399, '$', one), '$3.99')
  assert.equal(money(400, '$', one), '$4.0')
})

test('parses either decimal convention', () => {
  assert.equal(parseMoney('1.234,50'), 123450)
  assert.equal(parseMoney('1,234.50'), 123450)
  assert.equal(parseMoney('12,5'), 1250)
  assert.equal(parseMoney('12.5'), 1250)
  assert.equal(parseMoney('abc'), null)
  assert.equal(parseMoney('1.500.000'), 150000000)
  assert.equal(parseMoney('1,500,000'), 150000000)
  assert.equal(parseMoney('-1.500.000'), -150000000)
  assert.equal(parseMoney('1.2.3'), null)
  assert.equal(parseMoney('1.500.00'), null)
})

test('a typed amount follows the chosen decimal mark, and the dong has no cents', () => {
  assert.equal(parseMoney('500.000', ','), 50_000_000)
  assert.equal(parseMoney('1.500', ','), 150_000)
  assert.equal(parseMoney('-1.500', ','), -150_000)
  assert.equal(parseMoney('500,000', ','), 50_000)
  assert.equal(parseMoney('1,500', '.'), 150_000)
  assert.equal(parseMoney('1.500', '.'), 150)
  assert.equal(parseMoney('500,000', ',', true), 50_000_000)
  assert.equal(parseMoney('500.000', '.', true), 50_000_000)
  assert.deepEqual(['VND', 'JPY', 'AUD', 'QQQ'].map(wholeUnits), [true, true, false, false])
  assert.equal(parseMoney('12.5', ','), 1250)
  assert.equal(parseMoney('1234.50', ','), 123450)
  assert.equal(parseMoney('1234.567', ','), 123457)
  assert.equal(parseMoney('1.234,50', ','), 123450)
  assert.equal(parseMoney('0.500', ','), 50)
  assert.equal(parseMoney('1.500.000', '.'), 150000000)
  assert.equal(parseMoney('500.000'), 50_000)
  assert.equal(parseMoney('1,500'), 150)
})

test('a number too large for an amount is refused, not thrown', () => {
  assert.equal(parseMoney('99999999999999999999'), null)
  assert.equal(parseMoney('1e30'), null)
  assert.equal(parseMoney('1e999999999'), null)
  assert.equal(parseMoney('1e-999999999'), null)
  assert.equal(parseMoney('1.5E+7'), 1500000000)
  // Past what a JavaScript number holds exactly, though a 64-bit one would: refused too.
  assert.equal(centsOrNull(evaluate('99999999999+0').mul(evaluate('1000'))), null)
})

test('the calculator respects precedence', () => {
  assert.equal(evaluate('12+3').plain(), '15.00')
  assert.equal(evaluate('2+3×4').plain(), '14.00')
  assert.equal(evaluate('10÷4').plain(), '2.50')
  assert.equal(evaluate('10-3').plain(), '7.00')
  assert.equal(evaluate('12+').plain(), '12.00')
  assert.equal(evaluate('5÷0'), null)
})

test('the keypad amount shows grouped in threes', () => {
  assert.equal(display('0', '.', ','), '0')
  assert.equal(display('123', '.', ','), '123')
  assert.equal(display('1234', '.', ','), '1.234')
  assert.equal(display('12345', '.', ','), '12.345')
  assert.equal(display('123456789012', '.', ','), '123.456.789.012')
  assert.equal(display('1234.5+6789', '.', ','), '1.234,5+6.789')
  assert.equal(display('999×1000', '.', ','), '999×1.000')
  assert.equal(display('1234+', '.', ','), '1.234+')
  assert.equal(display('1234.', '.', ','), '1.234,')
  assert.equal(display('0.05', '.', ','), '0,05')
  assert.equal(display('-5000', '.', ','), '-5.000')
  assert.equal(display('1234.5', ',', '.'), '1,234.5')
})

test('a keypad sum too large for an amount is no amount, not a crash', () => {
  assert.equal(evaluate('999999999999×999999999999').plain(), '999999999998000000000001.00')
  assert.equal(sumCents('999999999999×999999999999'), null)
  assert.equal(sumCents('999999999999×99999999'), null)
  assert.equal(sumCents('99999999999+0'), 9_999_999_999_900)
  assert.equal(sumCents('12+3'), 1500)
  assert.equal(sumCents('5÷0'), null)
})

test('the keypad behaves as the phone one', () => {
  assert.equal(press('0', '5'), '5')
  assert.equal(press('12-', '+'), '12+')
  assert.equal(press('12.34', '5'), '12.34')
  assert.equal(press('12.', '5'), '12.5')
  assert.equal(press('0', '.'), '0.')
  assert.equal(backspace('5'), '0')
  assert.equal(hasPendingSum('12+3'), true)
  assert.equal(hasPendingSum('12'), false)
  assert.equal(keypadText(evaluate('2+3×4')), '14')
  assert.equal(keypadText(evaluate('10÷4')), '2.5')
})

test('conversions round as the phone rounds', () => {
  assert.equal(convert(130_000_000, 0.00005548), 7212)
  assert.equal(convert(490_000_000, 0.00005569), 27288)
  // Half up, as BigDecimal's HALF_UP, on the scaled amount of an edited bill.
  assert.equal(scaled(166_666_667, 20_000, 10_000), 333_333_334)
  assert.equal(scaled(5, 1, 2), 3)
})

test('percentages have one decimal place at most', () => {
  assert.equal(percent(15), '15%')
  assert.equal(percent(34.94), '34.9%')
  assert.equal(percent(100), '100%')
})
