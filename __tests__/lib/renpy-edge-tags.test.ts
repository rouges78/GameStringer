import { describe, it, expect } from 'vitest';
import { splitEdgeTags } from '@/lib/renpy-translate';

describe('splitEdgeTags', () => {
  it('peels the tags that open and close the line', () => {
    expect(splitEdgeTags("{i}You re-clip the rope.{/i}")).toEqual(['{i}', 'You re-clip the rope.', '{/i}']);
    expect(splitEdgeTags("{b}{i}Run.{/i}{/b}")).toEqual(['{b}{i}', 'Run.', '{/i}{/b}']);
  });
  it('leaves inner tags and interpolation in the body', () => {
    expect(splitEdgeTags("''A {b}{i}lot{/i}{/b}.''")).toEqual(['', "''A {b}{i}lot{/i}{/b}.''", '']);
    expect(splitEdgeTags("[name] is {i}here{/i}")).toEqual(['', '[name] is {i}here', '{/i}']);
  });
  it('keeps a line made only of tags whole', () => {
    expect(splitEdgeTags('{w=0.5}{/i}')).toEqual(['', '{w=0.5}{/i}', '']);
  });
});
