import 'package:build_ai/features/content/domain/hook_validator.dart';
import 'package:flutter_test/flutter_test.dart';

// The same examples, and the same answers, as supabase/functions/_shared/content/hook.test.ts: the app's
// counter must agree with the server's.
void main() {
  test('the limit is 125 characters and a hook at the limit is fine', () {
    expect(hookLimit, 125);
    final exactly = checkHook('a' * 125);
    expect(exactly.length, 125);
    expect(exactly.over, isFalse);
    expect(exactly.remaining, 0);
    expect(exactly.suggestion, isNull);
    expect(checkHook('a' * 126).over, isTrue);
  });

  test('Bengali is counted by code points', () {
    expect(hookLength('ঈদে নতুন পাঞ্জাবি'), 17);
    expect(hookLength('abc'), 3);
    expect(hookLength('a\u{1F600}b'), 3);
    expect(checkHook('   hello   ').length, 5);
  });

  test('an over-long hook ends on a whole sentence', () {
    const hook = 'ঈদের আগে নতুন পাঞ্জাবি খুঁজছেন? আমাদের সুতির পাঞ্জাবি পরলে সারাদিন আরাম, আর দেখতেও রাজকীয়। আজই অর্ডার করুন আর ঈদের দিন সবার নজর কাড়ুন।';
    final check = checkHook(hook);
    expect(check.length, 136);
    expect(check.over, isTrue);
    expect(check.remaining, -11);
    expect(check.suggestion, 'ঈদের আগে নতুন পাঞ্জাবি খুঁজছেন? আমাদের সুতির পাঞ্জাবি পরলে সারাদিন আরাম, আর দেখতেও রাজকীয়।');
    expect(hookLength(check.suggestion!), 91);
  });

  test('with no sentence end it cuts at a clause, then at a spaced hyphen, then at a word', () {
    const clause = 'This soft cotton panjabi keeps you cool all day long, and it looks great at every family gathering, wedding or Eid prayer you go to this season';
    expect(shortenHook(clause), 'This soft cotton panjabi keeps you cool all day long, and it looks great at every family gathering');

    const hyphen = 'A very long hook with spaces and a spaced hyphen - then more words that go on and on until it is way over the limit of one hundred and twenty five characters';
    expect(shortenHook(hyphen), 'A very long hook with spaces and a spaced hyphen');

    final words = List<String>.filled(40, 'word').join(' ');
    final byWord = shortenHook(words);
    expect(hookLength(byWord), 124);
    expect(byWord.endsWith('word'), isTrue);

    expect(hookLength(shortenHook('x' * 300)), 125);
  });

  test('a short hook is returned with its spaces tidied, and a suggestion never ends on a joining word', () {
    expect(shortenHook('  Eid   is here  '), 'Eid is here');
    const dangling = 'Planning a family trip this winter and looking for warm jackets that are light, soft and stylish and also easy to wash at home with and';
    expect(shortenHook(dangling, limit: 60), 'Planning a family trip this winter and looking for warm');
  });
}
