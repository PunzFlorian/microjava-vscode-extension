import * as assert from 'assert';
import { buildCompletions, KEYWORDS } from '../../../server/completions';
import { analyze } from '../support/analyzeHelper';

function itemFor(label: string, symbols: Parameters<typeof buildCompletions>[0]) {
  const item = buildCompletions(symbols).find(completion => completion.label === label);
  assert.ok(item, `no completion offered for ${label}`);
  return item;
}

suite('completions', () => {

  test('a class is inserted bare, not as a call', () => {
    // MicroJava has no constructors: `new Node;` takes no argument list and a
    // class name is otherwise a type. `Node()` never parses.
    const item = itemFor('Node', { classes: ['Node'], methods: [], variables: [] });

    assert.strictEqual(item.insertText, undefined);
    assert.strictEqual(item.insertTextFormat, undefined);
    assert.strictEqual(item.label, 'Node');
  });

  test('a singleton is inserted bare too', () => {
    // The collector puts singletons in the same bucket as classes, so this is
    // the same code path - but a singleton is used as `Cfg.width`, which makes
    // a trailing `()` just as wrong.
    const { classes } = analyze('program P singleton Cfg { int width; } { void main() { } }');
    assert.ok(classes.includes('Cfg'));

    const item = itemFor('Cfg', { classes, methods: [], variables: [] });
    assert.strictEqual(item.insertText, undefined);
  });

  test('a method still completes to a call with the cursor between the parens', () => {
    const item = itemFor('doIt', { classes: [], methods: ['doIt'], variables: [] });

    assert.strictEqual(item.insertText, 'doIt($0)');
    assert.strictEqual(item.insertTextFormat, 2, 'snippet format');
  });

  test('a variable is inserted bare', () => {
    const item = itemFor('count', { classes: [], methods: [], variables: ['count'] });
    assert.strictEqual(item.insertText, undefined);
  });

  test('keywords are offered', () => {
    const labels = buildCompletions({ classes: [], methods: [], variables: [] }).map(c => c.label);
    KEYWORDS.forEach(keyword => assert.ok(labels.includes(keyword), `missing keyword ${keyword}`));
  });

  test('nothing offered for a class carries a snippet, on a real course file', () => {
    const source = `program Test
  class Inner { int i; }
  Inner in;
{
  void main()
    Inner local;
  {
    local = new Inner;
  }
}`;
    const { classes, methods, variables } = analyze(source);
    const items = buildCompletions({ classes, methods, variables });

    const classItems = items.filter(item => item.detail === 'Class');
    assert.ok(classItems.length > 0, 'expected at least one class completion');
    classItems.forEach(item => {
      assert.strictEqual(item.insertText, undefined, `${item.label} should insert bare`);
    });
  });
});
