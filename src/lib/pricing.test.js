// تست واحد توابع قیمت‌گذاری فرانت (بدون DOM): node --test src/lib/pricing.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseToman, validateRuleForm, describeRule } from './pricing.js';

test('parseToman: ارقام فارسی/عربی و جداکننده‌ی هزارگان', () => {
  assert.equal(parseToman('۱٬۲۰۰'), 1200);
  assert.equal(parseToman('1,200'), 1200);
  assert.equal(parseToman('٣٥٠٠'), 3500);
  assert.equal(parseToman(1200), 1200);
});

test('parseToman: ورودی نامعتبر null می‌شود (منفی، اعشار، نماد علمی، خالی، حروف، NaN)', () => {
  for (const bad of ['-5', '12.5', '1e3', '', '  ', 'abc', null, undefined, NaN, 12.5, Infinity, {}, [], true, '99999999999999']) {
    assert.equal(parseToman(bad), null, String(bad));
  }
});

test('validateRuleForm: مبلغ ثابت', () => {
  assert.deepEqual(validateRuleForm({ ruleType: 'flat_fee', label: ' هزینه‌ی ارسال ', fee: '۱۵۰۰۰' }), { ok: true, value: { labelFa: 'هزینه‌ی ارسال', feeAmount: 15000 } });
  for (const fee of ['0', '-1', '1.5', '10000001', '']) assert.equal(validateRuleForm({ ruleType: 'flat_fee', label: 'ارسال', fee }).ok, false, fee);
  assert.equal(validateRuleForm({ ruleType: 'flat_fee', label: 'ا', fee: '100' }).ok, false);
});

test('validateRuleForm: محدوده‌ی قیمت', () => {
  assert.deepEqual(validateRuleForm({ ruleType: 'price_limits', label: 'محدوده', min: '1000', max: '5000' }).value, { labelFa: 'محدوده', minPrice: 1000, maxPrice: 5000 });
  assert.equal(validateRuleForm({ ruleType: 'price_limits', label: 'محدوده', min: '5000', max: '1000' }).ok, false);
  assert.equal(validateRuleForm({ ruleType: 'price_limits', label: 'محدوده', min: '0', max: '1000' }).ok, false);
  assert.equal(validateRuleForm({ ruleType: 'price_limits', label: 'محدوده', min: '1', max: '100000001' }).ok, false);
});

test('describeRule', () => {
  assert.match(describeRule({ ruleType: 'flat_fee', feeAmount: 15000 }), /تومان به هر سفارش اضافه می‌شود/);
  assert.match(describeRule({ ruleType: 'price_limits', minPrice: 1000, maxPrice: 5000 }), /بین/);
});
