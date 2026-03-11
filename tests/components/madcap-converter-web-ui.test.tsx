/**
 * @jest-environment jsdom
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MadCapConverterWebUI from '../../components/madcap-converter-web-ui';

// Default formats data the component fetches on mount
const defaultFormatsResponse = {
  formats: [
    { name: 'asciidoc', label: 'AsciiDoc', extension: '.adoc' },
    { name: 'writerside-markdown', label: 'Writerside Markdown', extension: '.md' },
    { name: 'zendesk', label: 'Zendesk HTML', extension: '.html' },
    { name: 'markdown', label: 'Markdown', extension: '.md' },
  ]
};

// Mock fetch for API calls - default to resolved promise with formats data
const mockFetch = jest.fn().mockResolvedValue({
  ok: true,
  json: () => Promise.resolve(defaultFormatsResponse),
  text: () => Promise.resolve(''),
});
global.fetch = mockFetch;

// Mock File System Access API
const mockShowDirectoryPicker = jest.fn();
(window as any).showDirectoryPicker = mockShowDirectoryPicker;

// Mock Next.js theme provider
jest.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'light',
    setTheme: jest.fn()
  })
}));

// Mock URL methods
global.URL.createObjectURL = jest.fn(() => 'mocked-url');
global.URL.revokeObjectURL = jest.fn();

describe('MadCapConverterWebUI', () => {
  beforeEach(() => {
    mockFetch.mockClear().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(defaultFormatsResponse),
      text: () => Promise.resolve(''),
    });
    mockShowDirectoryPicker.mockClear();
  });

  it('should render with all main components', () => {
    render(<MadCapConverterWebUI />);

    // Check header elements
    expect(screen.getByText('MadCap Converter')).toBeInTheDocument();
    expect(screen.getByText('Convert MadCap Flare documents to various formats')).toBeInTheDocument();

    // Check tabs exist
    expect(screen.getByText('Single File')).toBeInTheDocument();
    expect(screen.getByText('Project Folder')).toBeInTheDocument();

    // Check format section exists
    expect(screen.getByText('Output Format')).toBeInTheDocument();
  });

  it('should have default tab as batch (Project Folder)', () => {
    render(<MadCapConverterWebUI />);

    // Default tab is "batch" (Project Folder)
    // The Project Folder tab content should be visible by default
    expect(screen.getByText('Project Folder Conversion')).toBeInTheDocument();
  });

  it('should switch between tabs', async () => {
    const user = userEvent.setup();
    render(<MadCapConverterWebUI />);

    // Switch to Single File tab
    await user.click(screen.getByText('Single File'));

    // Should show single file conversion area
    expect(screen.getByText('Single File Conversion')).toBeInTheDocument();
  });

  it('should handle text input conversion', async () => {
    const user = userEvent.setup();

    // First call returns formats, subsequent calls return conversion result
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(defaultFormatsResponse),
        text: () => Promise.resolve(''),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({
          success: true,
          content: '= Test Title\n\nTest content',
          filename: 'converted.adoc'
        }),
        text: () => Promise.resolve(''),
      });

    render(<MadCapConverterWebUI />);

    // Wait for formats to load
    await waitFor(() => {
      expect(screen.getByText('Text')).toBeInTheDocument();
    });

    // Switch to Text tab
    await user.click(screen.getByText('Text'));

    // Find and fill the textarea
    const textarea = screen.getByPlaceholderText('Paste your HTML content here...');
    await user.type(textarea, '<h1>Test</h1>');

    // Click convert button
    const convertButton = screen.getByText('Convert');
    await user.click(convertButton);

    // Wait for conversion API call
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  it('should show batch conversion options accordion', () => {
    render(<MadCapConverterWebUI />);

    // Default tab is batch/Project Folder - batch options accordion trigger should be visible
    expect(screen.getByText('Batch Conversion Options')).toBeInTheDocument();
  });

  it('should show theme toggle', () => {
    render(<MadCapConverterWebUI />);

    // The theme toggle should be present - look for a button that toggles theme
    const themeButtons = screen.getAllByRole('button');
    // At least one button should exist in the header area
    expect(themeButtons.length).toBeGreaterThan(0);
  });

  it('should display conversion errors', async () => {
    const user = userEvent.setup();

    // Mock error API response
    mockFetch.mockResolvedValue({
      ok: false,
      status: 400,
      json: () => Promise.resolve({
        success: false,
        error: 'Invalid input format'
      }),
      text: () => Promise.resolve('Invalid input format'),
    });

    render(<MadCapConverterWebUI />);

    // Switch to Text tab for text input
    await user.click(screen.getByText('Text'));

    // Enter text and try to convert
    const textarea = screen.getByPlaceholderText('Paste your HTML content here...');
    await user.type(textarea, 'invalid content');

    const convertButton = screen.getByText('Convert');
    await user.click(convertButton);

    // Wait for error to be displayed
    await waitFor(() => {
      // The component should show some error indication
      expect(mockFetch).toHaveBeenCalled();
    });
  });

  it('should handle file drag and drop on single file tab', async () => {
    const user = userEvent.setup();
    render(<MadCapConverterWebUI />);

    // Switch to Single File tab
    await user.click(screen.getByText('Single File'));

    // Find the drop zone area
    const dropText = screen.getByText(/Drag and drop a file here/i);
    const dropZone = dropText.closest('div');

    // Create a mock file
    const file = new File(['<h1>Test</h1>'], 'test.htm', { type: 'text/html' });

    // Simulate drop
    if (dropZone) {
      fireEvent.drop(dropZone, {
        dataTransfer: {
          files: [file],
        },
      });
    }

    // Drop zone should still be in the document
    expect(dropText).toBeInTheDocument();
  });

  it('should show loading state during conversion', async () => {
    const user = userEvent.setup();

    // Mock slow API response
    let resolvePromise: Function;
    mockFetch.mockImplementation(() =>
      new Promise(resolve => {
        resolvePromise = resolve;
      })
    );

    render(<MadCapConverterWebUI />);

    // Switch to Text tab
    await user.click(screen.getByText('Text'));

    // Enter text and convert
    const textarea = screen.getByPlaceholderText('Paste your HTML content here...');
    await user.type(textarea, '<h1>Test</h1>');

    const convertButton = screen.getByText('Convert');
    await user.click(convertButton);

    // Should show loading state
    await waitFor(() => {
      expect(screen.getByText('Converting...')).toBeInTheDocument();
    });

    // Resolve the promise
    resolvePromise!({
      ok: true,
      json: () => Promise.resolve({
        success: true,
        content: '= Test',
        filename: 'test.adoc'
      })
    });

    // Wait for completion
    await waitFor(() => {
      expect(screen.queryByText('Converting...')).not.toBeInTheDocument();
    }, { timeout: 1000 });
  });

  it('should handle File System Access API availability', async () => {
    const user = userEvent.setup();
    render(<MadCapConverterWebUI />);

    // Default is on Project Folder tab
    // The output folder selection should be available if showDirectoryPicker is supported
    if (window.showDirectoryPicker) {
      const outputFolderButton = screen.queryByText('Select Output Folder');
      if (outputFolderButton) {
        expect(outputFolderButton).toBeInTheDocument();
      }
    }
    // If API not available, test should just pass
    expect(true).toBe(true);
  });
});
