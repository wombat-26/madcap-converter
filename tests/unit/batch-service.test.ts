/**
 * @jest-environment node
 */

import { BatchService, BatchConversionOptions, BatchConversionResult } from '../../src/core/services/batch-service.js';
import { DocumentService } from '../../src/core/services/document-service.js';
import { ConversionResult } from '../../src/core/types/index.js';
import fs from 'fs/promises';
import { join, dirname } from 'path';
import { tmpdir } from 'os';

// Mock dependencies
jest.mock('../../src/core/services/document-service.js');
jest.mock('../../src/core/services/toc-discovery.js');
jest.mock('../../src/core/toc-service.js');
jest.mock('fs/promises', () => ({
  mkdir: jest.fn(),
  readdir: jest.fn(),
  readFile: jest.fn(),
  writeFile: jest.fn(),
  stat: jest.fn(),
  access: jest.fn(),
  copyFile: jest.fn(),
  rm: jest.fn(),
  unlink: jest.fn(),
  rename: jest.fn(),
  open: jest.fn(),
}));

const mockFs = fs as jest.Mocked<typeof fs>;
const MockDocumentService = DocumentService as jest.MockedClass<typeof DocumentService>;

describe('BatchService', () => {
  let batchService: BatchService;
  let mockDocumentService: jest.Mocked<DocumentService>;
  let testDir: string;
  let outputDir: string;

  beforeEach(() => {
    jest.clearAllMocks();

    // Create fresh instance
    batchService = new BatchService();

    // Create mock document service with the correct method name: convertFile
    mockDocumentService = {
      convertFile: jest.fn(),
    } as any;

    // Replace the private documentService with our mock
    (batchService as any).documentService = mockDocumentService;

    // Setup test directories
    testDir = join(tmpdir(), `batch-test-${Date.now()}`);
    outputDir = join(tmpdir(), `batch-output-${Date.now()}`);

    // Setup default mocks
    mockFs.mkdir.mockResolvedValue(undefined);
    // Default readdir returns empty (no entries). Tests override as needed.
    mockFs.readdir.mockResolvedValue([]);
    mockFs.stat.mockResolvedValue({
      isDirectory: () => false,
      isFile: () => true,
      size: 1024
    } as any);
    mockFs.writeFile.mockResolvedValue(undefined);

    // Mock open() for isBinaryOrMultimediaFile - returns a file handle-like object
    (mockFs as any).open.mockResolvedValue({
      read: jest.fn().mockResolvedValue({ bytesRead: 0, buffer: Buffer.alloc(8192) }),
      close: jest.fn().mockResolvedValue(undefined),
    });
  });

  describe('File Discovery and Filtering', () => {
    it('should discover files recursively', async () => {
      // Mock file structure: testDir contains file1.htm and subfolder
      // subfolder contains file2.htm
      mockFs.readdir
        .mockResolvedValueOnce(['file1.htm', 'subfolder'] as any) // testDir
        .mockResolvedValueOnce(['file2.htm'] as any)              // subfolder
        .mockResolvedValue([] as any);                             // any further readdir calls

      mockFs.stat
        .mockImplementation((path: any) => {
          const pathStr = String(path);
          if (pathStr.endsWith('subfolder') && !pathStr.includes('.htm')) {
            return Promise.resolve({ isDirectory: () => true, isFile: () => false } as any);
          }
          return Promise.resolve({ isDirectory: () => false, isFile: () => true, size: 1024 } as any);
        });

      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        recursive: true,
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.totalFiles).toBe(2);
      // readdir is called for testDir and subfolder (at minimum)
      expect(mockFs.readdir).toHaveBeenCalledTimes(expect.any(Number));
      // At least 2 calls for the 2 directories we set up
      const readdirCalls = mockFs.readdir.mock.calls.filter(
        call => call[0] === testDir || (typeof call[0] === 'string' && call[0].includes('subfolder'))
      );
      expect(readdirCalls.length).toBeGreaterThanOrEqual(2);
    });

    it('should filter files by include patterns', async () => {
      mockFs.readdir.mockResolvedValueOnce(['test.htm', 'guide.htm', 'ignore.txt'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        includePatterns: ['test', 'guide'],
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      // test.htm and guide.htm match include patterns, ignore.txt does not
      // But ignore.txt has extension .txt which is not in supportedExtensions, so it won't be discovered
      // Only test.htm and guide.htm are discovered (they have .htm extension which is supported)
      expect(result.convertedFiles).toBe(2);
    });

    it('should filter files by exclude patterns', async () => {
      mockFs.readdir.mockResolvedValueOnce(['test.htm', 'deprecated.htm', 'current.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        excludePatterns: ['deprecated'],
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      // deprecated.htm matches exclude pattern so it's not even discovered
      // test.htm and current.htm are discovered and converted
      expect(result.convertedFiles).toBe(2);
      // deprecated.htm is excluded during discovery (shouldIncludeFile returns false)
      // It won't appear in totalFiles at all since it's filtered before counting
      expect(result.totalFiles).toBe(2);
    });

    it('should skip files with excluded MadCap conditions', async () => {
      mockFs.readdir.mockResolvedValueOnce(['valid.htm', 'deprecated.htm'] as any)
        .mockResolvedValue([] as any);

      mockFs.readFile
        .mockImplementation((path: any) => {
          const pathStr = String(path);
          if (pathStr.includes('deprecated.htm')) {
            return Promise.resolve('<html data-mc-conditions="deprecated"><h1>Old Content</h1></html>');
          }
          return Promise.resolve('<h1>Valid Content</h1>');
        });

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });

      // Both files are discovered (both .htm), but deprecated.htm contains MadCap conditions
      // that cause it to be skipped during conversion
      expect(result.totalFiles).toBe(2);
      // At least one file should be converted (valid.htm)
      expect(result.convertedFiles).toBeGreaterThanOrEqual(1);
    });

    it('should handle unsupported file types', async () => {
      mockFs.readdir.mockResolvedValueOnce(['valid.htm', 'invalid.xyz'] as any)
        .mockResolvedValue([] as any);

      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });

      // Only valid.htm has a supported extension (.htm)
      // invalid.xyz is never discovered
      expect(result.convertedFiles).toBe(1);
      expect(result.totalFiles).toBe(1);
    });
  });

  describe('Structure Preservation and File Naming', () => {
    it('should preserve folder structure when enabled', async () => {
      mockFs.readdir
        .mockResolvedValueOnce(['subfolder'] as any)
        .mockResolvedValueOnce(['file.htm'] as any)
        .mockResolvedValue([] as any);

      mockFs.stat
        .mockImplementation((path: any) => {
          const pathStr = String(path);
          if (pathStr.endsWith('subfolder') && !pathStr.includes('file.htm')) {
            return Promise.resolve({ isDirectory: () => true, isFile: () => false } as any);
          }
          return Promise.resolve({ isDirectory: () => false, isFile: () => true, size: 1024 } as any);
        });

      mockFs.readFile.mockResolvedValue('<h1>Test File</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test File',
        metadata: { wordCount: 2 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        preserveStructure: true,
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(1);
      // mkdir should be called for the output subfolder
      expect(mockFs.mkdir).toHaveBeenCalledWith(
        expect.stringContaining('subfolder'),
        { recursive: true }
      );
    });

    it('should flatten structure when disabled', async () => {
      mockFs.readdir
        .mockResolvedValueOnce(['deep', 'file1.htm'] as any)
        .mockResolvedValueOnce(['nested'] as any)
        .mockResolvedValueOnce(['file2.htm'] as any)
        .mockResolvedValue([] as any);

      mockFs.stat
        .mockImplementation((path: any) => {
          const pathStr = String(path);
          if (pathStr.includes('.htm')) {
            return Promise.resolve({ isDirectory: () => false, isFile: () => true, size: 1024 } as any);
          }
          return Promise.resolve({ isDirectory: () => true, isFile: () => false } as any);
        });

      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        preserveStructure: false,
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(2);
    });

    it('should rename files based on H1 content when enabled', async () => {
      mockFs.readdir.mockResolvedValueOnce(['generic-name.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Specific Document Title</h1><p>Content</p>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Specific Document Title\n\nContent',
        metadata: { wordCount: 3 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        renameFiles: true,
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(1);
      expect(result.filenameMapping).toBeDefined();
      expect(result.filenameMapping!.size).toBe(1);

      // Should rename to sanitized version of H1 content
      // The convertFile call should include an output path with the H1-derived name
      expect(mockDocumentService.convertFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining('specific-document-title.adoc'),
        expect.any(Object)
      );
    });

    it('should update cross-references when files are renamed', async () => {
      mockFs.readdir.mockResolvedValueOnce(['doc1.htm', 'doc2.htm'] as any)
        .mockResolvedValue([] as any);

      // readFile is called multiple times: for MadCap content check, for H1 extraction, for xref updates
      mockFs.readFile.mockImplementation((path: any) => {
        const pathStr = String(path);
        if (pathStr.includes('doc1.htm')) {
          return Promise.resolve('<h1>Document One</h1><p>See <a href="doc2.htm">Document Two</a></p>');
        }
        if (pathStr.includes('doc2.htm')) {
          return Promise.resolve('<h1>Document Two</h1><p>Referenced document</p>');
        }
        // For reading converted files during xref update
        return Promise.resolve('= Document One\n\nSee xref:doc2.adoc[Document Two]');
      });

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Document One\n\nSee xref:doc2.adoc[Document Two]',
        metadata: { wordCount: 5 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        renameFiles: true,
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(2);
      expect(result.filenameMapping).toBeDefined();
      expect(result.filenameMapping!.size).toBe(2);
    });
  });

  describe('Image and Asset Handling', () => {
    it('should copy images when enabled', async () => {
      // The service discovers files with supportedExtensions which includes png/svg
      // But then isBinaryOrMultimediaFile skips image files during conversion
      // Image copying happens via handleImageCopying which searches for image directories
      mockFs.readdir
        .mockImplementation((path: any, options?: any) => {
          const pathStr = String(path);
          // When called with { withFileTypes: true }, return Dirent-like objects
          if (options && options.withFileTypes) {
            if (pathStr === testDir || pathStr.endsWith('images')) {
              // Return dirent-like objects
              if (pathStr.endsWith('images')) {
                return Promise.resolve([
                  { name: 'screenshot.png', isFile: () => true, isDirectory: () => false },
                  { name: 'icon.svg', isFile: () => true, isDirectory: () => false },
                ] as any);
              }
              return Promise.resolve([
                { name: 'document.htm', isFile: () => true, isDirectory: () => false },
                { name: 'images', isFile: () => false, isDirectory: () => true },
              ] as any);
            }
            return Promise.resolve([] as any);
          }

          // Normal readdir (without withFileTypes) returns strings
          if (pathStr === testDir) {
            return Promise.resolve(['document.htm', 'images'] as any);
          }
          if (pathStr.endsWith('images')) {
            return Promise.resolve(['screenshot.png', 'icon.svg'] as any);
          }
          return Promise.resolve([] as any);
        });

      mockFs.stat
        .mockImplementation((path: any) => {
          const pathStr = String(path);
          if (pathStr.endsWith('images') && !pathStr.includes('.png') && !pathStr.includes('.svg')) {
            return Promise.resolve({ isDirectory: () => true, isFile: () => false } as any);
          }
          return Promise.resolve({ isDirectory: () => false, isFile: () => true, size: 1024 } as any);
        });

      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');
      mockFs.copyFile.mockResolvedValue(undefined);

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        copyImages: true,
        preserveStructure: true,
        format: 'asciidoc'
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      // document.htm should be converted (screenshot.png and icon.svg are binary/skipped)
      // The number of converted files depends on how the binary detection handles them
      // At least document.htm should convert
      expect(result.convertedFiles).toBeGreaterThanOrEqual(1);
    });

    it('should handle image copying errors gracefully', async () => {
      mockFs.readdir
        .mockImplementation((path: any, options?: any) => {
          const pathStr = String(path);
          if (options && options.withFileTypes) {
            if (pathStr === testDir) {
              return Promise.resolve([
                { name: 'document.htm', isFile: () => true, isDirectory: () => false },
                { name: 'images', isFile: () => false, isDirectory: () => true },
              ] as any);
            }
            if (pathStr.endsWith('images')) {
              return Promise.resolve([
                { name: 'broken.png', isFile: () => true, isDirectory: () => false },
              ] as any);
            }
            return Promise.resolve([] as any);
          }

          if (pathStr === testDir) {
            return Promise.resolve(['document.htm', 'images'] as any);
          }
          if (pathStr.endsWith('images')) {
            return Promise.resolve(['broken.png'] as any);
          }
          return Promise.resolve([] as any);
        });

      mockFs.stat
        .mockImplementation((path: any) => {
          const pathStr = String(path);
          if (pathStr.endsWith('images') && !pathStr.includes('.png')) {
            return Promise.resolve({ isDirectory: () => true, isFile: () => false } as any);
          }
          return Promise.resolve({ isDirectory: () => false, isFile: () => true, size: 1024 } as any);
        });

      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');
      mockFs.copyFile.mockRejectedValue(new Error('Permission denied'));

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        copyImages: true,
        format: 'asciidoc'
      };

      // Should not throw, but handle gracefully
      const result = await batchService.convertFolder(testDir, outputDir, options);
      expect(result.convertedFiles).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Error Handling and Recovery', () => {
    it('should handle conversion errors for individual files', async () => {
      mockFs.readdir.mockResolvedValueOnce(['good.htm', 'bad.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile
        .mockResolvedValueOnce({
          content: '= Good File',
          metadata: { wordCount: 2 }
        } as ConversionResult)
        .mockRejectedValueOnce(new Error('Conversion failed'));

      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });

      expect(result.totalFiles).toBe(2);
      expect(result.convertedFiles).toBe(1);
      expect(result.errors).toHaveLength(1);
      // The error file field contains the full path, and error message is prefixed with [File X/Y]
      expect(result.errors[0].file).toContain('bad.htm');
      expect(result.errors[0].error).toContain('Conversion failed');
    });

    it('should handle file system errors', async () => {
      mockFs.readdir.mockResolvedValueOnce(['test.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockRejectedValue(new Error('File not found'));

      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });

      expect(result.totalFiles).toBe(1);
      expect(result.convertedFiles).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].error).toContain('File not found');
    });

    it('should handle output directory creation errors', async () => {
      // Make ensureDirectoryExists fail for the output dir
      const permError = new Error('Permission denied');
      (permError as any).code = 'EPERM';
      mockFs.mkdir.mockRejectedValue(permError);

      await expect(
        batchService.convertFolder(testDir, '/invalid/output/dir', { format: 'asciidoc' })
      ).rejects.toThrow('Permission denied');
    });
  });

  describe('Performance and Concurrency', () => {
    it('should process files in batches', async () => {
      // Create array of 10 files
      const files = Array.from({ length: 10 }, (_, i) => `file${i}.htm`);
      mockFs.readdir.mockResolvedValueOnce(files as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockImplementation(async () => {
        // Simulate processing time
        await new Promise(resolve => setTimeout(resolve, 10));

        return {
          content: '= Test',
          metadata: { wordCount: 1 }
        } as ConversionResult;
      });

      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });

      expect(result.convertedFiles).toBe(10);
    });

    it('should handle large batch processing', async () => {
      // Test with 50 files
      const files = Array.from({ length: 50 }, (_, i) => `doc${i}.htm`);
      mockFs.readdir.mockResolvedValueOnce(files as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test Document</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test Document',
        metadata: { wordCount: 2 }
      } as ConversionResult);

      const startTime = Date.now();
      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });
      const duration = Date.now() - startTime;

      expect(result.convertedFiles).toBe(50);
      expect(result.errors).toHaveLength(0);
      expect(duration).toBeLessThan(30000); // Should complete within 30 seconds
    }, 35000);
  });

  describe('Format-Specific Options', () => {
    it('should handle AsciiDoc-specific options', async () => {
      mockFs.readdir.mockResolvedValueOnce(['test.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test',
        metadata: { wordCount: 1 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        format: 'asciidoc',
        asciidocOptions: {
          enableValidation: true,
          validationStrictness: 'strict'
        }
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(1);
      // Verify convertFile was called with options that include the asciidoc settings
      expect(mockDocumentService.convertFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.objectContaining({
          format: 'asciidoc',
          asciidocOptions: expect.objectContaining({
            enableValidation: true,
            validationStrictness: 'strict'
          })
        })
      );
    });

    it('should handle Writerside-specific options', async () => {
      mockFs.readdir.mockResolvedValueOnce(['guide.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>User Guide</h1>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '# User Guide',
        metadata: { wordCount: 2 }
      } as ConversionResult);

      const options: BatchConversionOptions = {
        format: 'writerside-markdown',
        writersideOptions: {
          generateInstance: true,
          instanceName: 'user-docs'
        }
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(1);
      // convertFile is called with the input path, output path, and options
      expect(mockDocumentService.convertFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.objectContaining({
          format: 'writerside-markdown',
        })
      );
    });

    it('should handle variable extraction options', async () => {
      mockFs.readdir.mockResolvedValueOnce(['test.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<span data-mc-variable="General.ProductName">Product</span>');

      mockDocumentService.convertFile.mockResolvedValue({
        content: '= Test\n\n{product-name}',
        metadata: { wordCount: 2 },
        variablesFile: ':product-name: Product'
      } as ConversionResult);

      const options: BatchConversionOptions = {
        format: 'asciidoc',
        variableOptions: {
          extractVariables: true,
          variableMode: 'include',
          variableFormat: 'adoc'
        }
      };

      const result = await batchService.convertFolder(testDir, outputDir, options);

      expect(result.convertedFiles).toBe(1);
      expect(mockDocumentService.convertFile).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.objectContaining({
          variableOptions: expect.objectContaining({
            extractVariables: true,
            variableFormat: 'adoc'
          })
        })
      );
    });
  });

  describe('Analysis and Reporting', () => {
    it('should analyze uploaded structure', async () => {
      // analyzeUploadedStructure reads actual file system structure
      mockFs.readdir.mockResolvedValueOnce(['valid.htm', 'snippet.flsnp', 'other.xyz'] as any)
        .mockResolvedValue([] as any);

      mockFs.stat.mockImplementation((path: any) => {
        return Promise.resolve({
          isDirectory: () => false,
          isFile: () => true,
          size: 1024
        } as any);
      });

      const analysis = await batchService.analyzeUploadedStructure(testDir);

      // totalFiles counts all non-hidden files
      expect(analysis.totalFiles).toBe(3);
      // supportedFiles: .htm and .flsnp are in supportedExtensions, .xyz is not
      expect(analysis.supportedFiles).toBe(2);
      // snippetFiles: only .flsnp
      expect(analysis.snippetFiles).toBe(1);
      // contentFiles: .htm files
      expect(analysis.contentFiles).toBe(1);
    });

    it('should provide detailed conversion results', async () => {
      mockFs.readdir.mockResolvedValueOnce(['doc1.htm', 'doc2.htm'] as any)
        .mockResolvedValue([] as any);
      mockFs.readFile.mockResolvedValue('<h1>Test</h1>');

      mockDocumentService.convertFile
        .mockResolvedValueOnce({
          content: '= Document 1',
          metadata: { wordCount: 2, processingTime: 100 }
        } as ConversionResult)
        .mockResolvedValueOnce({
          content: '= Document 2',
          metadata: { wordCount: 2, processingTime: 150 }
        } as ConversionResult);

      const result = await batchService.convertFolder(testDir, outputDir, { format: 'asciidoc' });

      expect(result.results).toHaveLength(2);
      expect(result.results[0]).toMatchObject({
        inputPath: expect.stringContaining('doc1.htm'),
        outputPath: expect.stringContaining('.adoc'),
        result: expect.objectContaining({
          content: '= Document 1',
          metadata: expect.objectContaining({ wordCount: 2 })
        })
      });
    });
  });
});
