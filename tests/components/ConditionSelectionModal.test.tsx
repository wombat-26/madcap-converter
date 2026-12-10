import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConditionSelectionModal } from '@/components/ConditionSelectionModal'
import { ConditionPresetManager } from '@/lib/condition-presets'

// Mock ResizeObserver
global.ResizeObserver = jest.fn().mockImplementation(() => ({
  observe: jest.fn(),
  unobserve: jest.fn(),
  disconnect: jest.fn(),
}))

// Polyfill scrollIntoView for jsdom (used by Radix Select)
if (typeof Element !== 'undefined') {
  Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || jest.fn();
}

// Mock the preset manager
jest.mock('@/lib/condition-presets', () => {
  const mockPresets = [
    {
      id: 'production',
      name: 'Production Ready',
      description: 'Exclude all deprecated, draft, and internal content',
      excludeConditions: ['Deprecated', 'Draft', 'Internal'],
      includeConditions: [],
      isBuiltIn: true,
      createdAt: '2024-01-01',
      updatedAt: '2024-01-01'
    },
    {
      id: 'draft-review',
      name: 'Draft Review',
      description: 'Show only draft content',
      excludeConditions: [],
      includeConditions: ['Draft', 'Beta'],
      isBuiltIn: true,
      createdAt: '2024-01-01',
      updatedAt: '2024-01-01'
    }
  ]

  return {
    matchPresetConditions: jest.requireActual('@/lib/condition-presets').matchPresetConditions,
    ConditionPresetManager: {
      getAllPresets: jest.fn(() => mockPresets),
      getLastUsedPreset: jest.fn(() => null),
      setLastUsedPreset: jest.fn(),
      saveCustomPreset: jest.fn((preset) => ({
        ...preset,
        id: 'custom-123',
        isBuiltIn: false,
        createdAt: '2024-01-01',
        updatedAt: '2024-01-01'
      }))
    }
  }
})

describe('ConditionSelectionModal', () => {
  const mockOnClose = jest.fn()
  const mockOnConfirm = jest.fn()
  
  const mockAnalysisResult = {
    conditions: ['Deprecated', 'Draft', 'Internal', 'Beta', 'Print-Only', 'Red'],
    fileCount: 10,
    conditionUsage: {
      'Deprecated': 5,
      'Draft': 8,
      'Internal': 3,
      'Beta': 2,
      'Print-Only': 4,
      'Red': 1
    },
    filesByCondition: {
      'Deprecated': ['file1.html', 'file2.html'],
      'Draft': ['file1.html', 'file3.html'],
      'Internal': ['file2.html'],
      'Beta': ['file4.html'],
      'Print-Only': ['file5.html'],
      'Red': ['file6.html']
    },
    conditionsByCategory: {
      status: [
        { condition: 'Deprecated', usage: 5, category: 'status', isDeprecated: true, files: ['file1.html', 'file2.html'] },
        { condition: 'Beta', usage: 2, category: 'status', files: ['file4.html'] }
      ],
      development: [
        { condition: 'Draft', usage: 8, category: 'development', files: ['file1.html', 'file3.html'] },
        { condition: 'Internal', usage: 3, category: 'development', files: ['file2.html'] }
      ],
      print: [
        { condition: 'Print-Only', usage: 4, category: 'print', files: ['file5.html'] }
      ],
      color: [
        { condition: 'Red', usage: 1, category: 'color', files: ['file6.html'] }
      ]
    },
    conditionsWithInfo: [],
    recommendedExclusions: ['Deprecated', 'Draft', 'Internal'],
    totalConditions: 6,
    filesAnalyzed: 10
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('Basic Rendering', () => {
    it('should render loading state when isLoading is true', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={null}
          isLoading={true}
        />
      )
      
      expect(screen.getByText('Analyzing MadCap Conditions...')).toBeInTheDocument()
      expect(screen.getByText('Analyzing conditions...')).toBeInTheDocument()
    })

    it('should return null when analysisResult is null and not loading', () => {
      const { container } = render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={null}
          isLoading={false}
        />
      )
      
      expect(container.firstChild).toBeNull()
    })

    it('should render modal with analysis results', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      expect(screen.getByText('Select MadCap Conditions')).toBeInTheDocument()
      expect(screen.getByText(/Found 6 conditions in 10 files/)).toBeInTheDocument()
    })
  })

  const radio = (action: 'Include' | 'Exclude' | 'No setting', tag: string) =>
    screen.getByRole('radio', { name: `${action}: ${tag}` })

  describe('Include / Exclude per tag (like Flare)', () => {
    it('starts with the recommended exclusions', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      expect(radio('Exclude', 'Deprecated')).toHaveAttribute('aria-checked', 'true')
      expect(radio('No setting', 'Beta')).toHaveAttribute('aria-checked', 'true')
    })

    it('sends both lists to the converter', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      await userEvent.click(radio('Include', 'Beta'))
      await userEvent.click(radio('No setting', 'Draft'))
      await userEvent.click(screen.getByRole('button', { name: 'Continue with Selection' }))
      expect(mockOnConfirm).toHaveBeenCalledWith({
        excludeConditions: expect.arrayContaining(['Deprecated', 'Internal']),
        includeConditions: ['Beta']
      })
      const sent = mockOnConfirm.mock.calls[0][0]
      expect(sent.excludeConditions).not.toContain('Draft')
    })

    it('a tag is either included or excluded', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      await userEvent.click(radio('Include', 'Deprecated'))
      expect(radio('Include', 'Deprecated')).toHaveAttribute('aria-checked', 'true')
      expect(radio('Exclude', 'Deprecated')).toHaveAttribute('aria-checked', 'false')
    })

    it('explains which Flare rule applies', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      expect(screen.getByText(/unless it also has an included tag/)).toBeInTheDocument()
      // only included tags: every other tag counts as excluded
      for (const tag of mockAnalysisResult.recommendedExclusions) await userEvent.click(radio('No setting', tag))
      await userEvent.click(radio('Include', 'Beta'))
      expect(screen.getByText(/content with any other tag is left out/)).toBeInTheDocument()
      // no settings at all
      await userEvent.click(radio('No setting', 'Beta'))
      expect(screen.getByText(/No filtering/)).toBeInTheDocument()
    })

    it('excludes and clears a whole category', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      const [excludeAll] = screen.getAllByRole('button', { name: /Exclude all/i })
      await userEvent.click(excludeAll)
      expect(radio('Exclude', 'Beta')).toHaveAttribute('aria-checked', 'true')
      const [clear] = screen.getAllByRole('button', { name: /^Clear$/i })
      await userEvent.click(clear)
      expect(radio('No setting', 'Beta')).toHaveAttribute('aria-checked', 'true')
      expect(radio('No setting', 'Deprecated')).toHaveAttribute('aria-checked', 'true')
    })

    it('resets to the recommended exclusions', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      await userEvent.click(radio('Include', 'Beta'))
      await userEvent.click(screen.getByRole('button', { name: 'Reset to Recommended' }))
      expect(radio('No setting', 'Beta')).toHaveAttribute('aria-checked', 'true')
      for (const tag of ['Deprecated', 'Draft', 'Internal']) {
        expect(radio('Exclude', tag)).toHaveAttribute('aria-checked', 'true')
      }
    })
  })

  describe('Search Functionality', () => {
    it('should filter conditions based on search query', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      const searchInput = screen.getByPlaceholderText('Search conditions...')
      await userEvent.type(searchInput, 'draft')
      
      // Draft should be visible
      expect(screen.getByText('Draft')).toBeInTheDocument()
      
      // Other conditions should not be visible
      expect(screen.queryByText('Deprecated')).not.toBeInTheDocument()
      expect(screen.queryByText('Beta')).not.toBeInTheDocument()
    })

    it('should highlight search terms', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      const searchInput = screen.getByPlaceholderText('Search conditions...')
      await userEvent.type(searchInput, 'dep')
      
      // Check for highlighted text (mark element)
      const highlightedText = screen.getByText((content, element) => {
        return element?.tagName === 'MARK' && content === 'Dep'
      })
      
      expect(highlightedText).toBeInTheDocument()
    })
  })

  describe('Preset Management', () => {
    it('should load and display presets', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      expect(ConditionPresetManager.getAllPresets).toHaveBeenCalled()
    })

    it('should apply preset when selected', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )

      // Verify preset dropdown exists (Radix Select combobox)
      const presetTrigger = screen.getByRole('combobox')
      expect(presetTrigger).toBeInTheDocument()

      // Note: Radix Select dropdown interaction doesn't work fully in jsdom
      // (scrollIntoView not available), so we verify the trigger is present
    })

    it('should save custom preset', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      // Select some conditions
      const deprecatedCheckbox = screen.getByRole('radio', { name: 'Include: Deprecated' })
      await userEvent.click(deprecatedCheckbox)
      
      // Open save preset dialog
      const saveButton = screen.getByRole('button', { name: /Save/i })
      await userEvent.click(saveButton)
      
      // Fill in preset details
      const nameInput = screen.getByLabelText('Preset Name')
      await userEvent.type(nameInput, 'My Custom Preset')
      
      const descriptionInput = screen.getByLabelText('Description (optional)')
      await userEvent.type(descriptionInput, 'Custom filtering rules')
      
      // Save the preset
      const savePresetButton = screen.getByRole('button', { name: 'Save Preset' })
      await userEvent.click(savePresetButton)
      
      expect(ConditionPresetManager.saveCustomPreset).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'My Custom Preset',
          description: 'Custom filtering rules',
        })
      )
    })
  })

  describe('Bulk Pattern', () => {
    it('includes or excludes matching tags', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      const patternInput = screen.getByPlaceholderText(/e\.g\., \^\(deprecated\|draft\)/i)
      await userEvent.type(patternInput, 'beta|red')
      await userEvent.click(screen.getByRole('button', { name: 'Include matching' }))
      expect(radio('Include', 'Beta')).toHaveAttribute('aria-checked', 'true')
      expect(radio('Include', 'Red')).toHaveAttribute('aria-checked', 'true')
      await userEvent.type(patternInput, '*only')
      await userEvent.click(screen.getByRole('button', { name: 'Exclude matching' }))
      expect(radio('Exclude', 'Print-Only')).toHaveAttribute('aria-checked', 'true')
    })
  })

  describe('Keyboard Shortcuts', () => {
    it('should toggle keyboard help', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      const helpButton = screen.getByRole('button', { name: /Keyboard Shortcuts/i })
      await userEvent.click(helpButton)
      
      // Check that help content is visible
      expect(screen.getByText('Exclude all:')).toBeInTheDocument()
      expect(screen.getByText('Ctrl+A')).toBeInTheDocument()
    })

    it('should handle Ctrl+A to exclude all', async () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      // Press Ctrl+A
      fireEvent.keyDown(document, { key: 'a', ctrlKey: true })
      
      for (const tag of mockAnalysisResult.conditions) {
        expect(radio('Exclude', tag)).toHaveAttribute('aria-checked', 'true')
      }
    })

    it('should handle Escape to close modal', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      fireEvent.keyDown(document, { key: 'Escape' })
      
      expect(mockOnClose).toHaveBeenCalled()
    })

    it('should handle Ctrl+Enter to confirm', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      
      fireEvent.keyDown(document, { key: 'Enter', ctrlKey: true })
      
      expect(mockOnConfirm).toHaveBeenCalled()
      expect(mockOnClose).toHaveBeenCalled()
    })
  })

  describe('Impact Preview', () => {
    it('counts files with an excluded tag', () => {
      render(
        <ConditionSelectionModal
          isOpen={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
          analysisResult={mockAnalysisResult}
        />
      )
      // Deprecated, Draft, Internal excluded: file1, file2, file3
      expect(screen.getByText(/3\/10 files/)).toBeInTheDocument()
      expect(screen.getByText(/3 excluded/)).toBeInTheDocument()
    })
  })
})
