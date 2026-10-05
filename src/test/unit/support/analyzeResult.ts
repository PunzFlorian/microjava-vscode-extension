import * as assert from 'assert';

import { AnalyzeResult, Symtab } from '../../../adapter/protocol';

/**
 * The symbol table of an analysis that was supposed to produce one.
 *
 * `AnalyzeResult.symtab` is nullable because a parse that *crashed* may not
 * have got as far as building one - but every test that reaches for it is
 * asserting about an analysis that completed, so a null there is a failed
 * expectation rather than a case to handle. Asserting here says that once,
 * loudly, instead of each call site claiming it with a `!`.
 */
export function symtabOf(result: AnalyzeResult): Symtab {
    assert.ok(result.symtab, `${result.path} produced no symbol table`);
    return result.symtab;
}
