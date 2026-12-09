import { mergeSelection } from '@/components/FileUploadZone'

const file = (path: string) => {
  const f = new File(['x'], path.split('/').pop()!)
  Object.defineProperty(f, 'webkitRelativePath', { value: path.includes('/') ? path : '' })
  return f
}

describe('mergeSelection', () => {
  it('replaces a dropped project by a Word file', () => {
    const project = [file('Proj/Content/a.htm'), file('Proj/Project/b.flvar')]
    const word = [file('Doku.docx')]
    expect(mergeSelection(project, word)).toEqual(word)
  })
  it('replaces loose files by a project', () => {
    const project = [file('Proj/Content/a.htm')]
    expect(mergeSelection([file('x.htm')], project)).toEqual(project)
  })
  it('adds loose files to loose files', () => {
    const a = file('a.htm'), b = file('b.docx')
    expect(mergeSelection([a], [b])).toEqual([a, b])
  })
})
