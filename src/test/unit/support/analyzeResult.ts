import * as assert from 'assert';

import { AnalyzeResult, Symtab } from '../../../adapter/protocol';

/** The symtab of an analysis expected to complete; asserts non-null once instead of `!` at each call site. */
export function symtabOf(result: AnalyzeResult): Symtab {
    assert.ok(result.symtab, `${result.path} produced no symbol table`);
    return result.symtab;
}
