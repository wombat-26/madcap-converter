"use client"

import React, { useState, useCallback, useEffect } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { HelpDialog } from '@/components/HelpDialog'
import { LanguageSwitch } from '@/components/LanguageSwitch'
import { useT } from '@/lib/i18n'
import { 
  FileText, 
  Settings, 
  Play, 
  Download,
  FileCode,
  Globe,
  Palette,
  Tag,
  Shield,
  AlertTriangle,
  X,
} from 'lucide-react'
import Image from 'next/image'
import { ThemeToggle } from '@/components/theme-toggle'
import { FileUploadZone } from '@/components/FileUploadZone'
import { ProgressTracker } from '@/components/ProgressTracker'
import { AsciidocOptions } from '@/components/options/AsciidocOptions'
import { MarkdownOptions } from '@/components/options/MarkdownOptions'
import { VariableOptions } from '@/components/options/VariableOptions'
import { GlossaryOptions } from '@/components/options/GlossaryOptions'
import { useConversionStore } from '@/stores/useConversionStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useNotificationStore } from '@/stores/useNotificationStore'
import { ConditionSelectionModal } from '@/components/ConditionSelectionModal'
import JSZip from 'jszip'
import { buildUploadBundle, MAX_BUNDLE_BYTES, restoreMedia } from '@/lib/upload-bundle'
import { relativePathOf } from '@/lib/folder-utils'
import { expandWordFiles, WORD_RX } from '@/lib/word-in-browser'

export default function MadCapConverterWebUI() {
  const appVersion = process.env.NEXT_PUBLIC_APP_VERSION || 'dev'
  const [activeTab, setActiveTab] = useState('batch')
  const [outputFolderName, setOutputFolderName] = useState('converted-madcap-project')
  // false until the user types a name: then the name follows the selection
  const [outputNameEdited, setOutputNameEdited] = useState(false)
  const [supportsFileSystemAccess, setSupportsFileSystemAccess] = useState(false)
  const [selectedOutputDir, setSelectedOutputDir] = useState<FileSystemDirectoryHandle | null>(null)
  
  // Zustand stores
  const {
    format,
    setFormat,
    options,
    updateOptions,
    updateAsciidocOptions,
    updateMarkdownOptions,
    updateVariableOptions,
    updateGlossaryOptions,
    files,
    setFiles,
    addFiles,
    clearFiles,
    isProcessing,
    sessionId,
    setProcessingState,
    // Condition-related state
    conditionAnalysisResult,
    showConditionModal,
    isAnalyzingConditions,
    selectedExcludeConditions,
    selectedIncludeConditions,
    setShowConditionModal,
    setSelectedConditions,
    analyzeConditions,
  } = useConversionStore()
  
  const { preferences, toggleAdvancedOptions } = useSettingsStore()
  const { success, error: showError, warning, info } = useNotificationStore()
  const t = useT()
  
  // Single file state (for single file tab)
  const [singleFile, setSingleFile] = useState<File[]>([])
  
  // Text input state (for text tab)
  const [inputText, setInputText] = useState('')
  
  // Batch options
  const [preserveStructure, setPreserveStructure] = useState(true)
  const [renameFiles, setRenameFiles] = useState(true)
  const [copyImages, setCopyImages] = useState(true)
  const [recursive, setRecursive] = useState(true)
  // Flare targets (.fltar) in the dropped project: one output folder per target
  const [useTargets, setUseTargets] = useState(false)
  // AsciiDoc: keep conditions as ifndef/endif instead of resolving them
  const [keepConditions, setKeepConditions] = useState(false)
  // snippet blocks as separate files (AsciiDoc include::, Writerside <include>)
  const [snippetFiles, setSnippetFiles] = useState(false)
  const hasTargets = files.some(f => /\.fltar$/i.test(relativePathOf(f)))
  // Preflight warnings modal state
  const [preflightWarnings, setPreflightWarnings] = useState<string[]>([])
  const [showPreflightModal, setShowPreflightModal] = useState(false)

  useEffect(() => {
    setSupportsFileSystemAccess('showDirectoryPicker' in window)
  }, [])

  const handleSelectOutputDirectory = async () => {
    if (!supportsFileSystemAccess) {
      return
    }
    
    try {
      const dirHandle = await (window as any).showDirectoryPicker({
        mode: 'readwrite',
        startIn: 'documents'
      })
      setSelectedOutputDir(dirHandle)
      info(t('Output directory selected'), t('Files will be saved to: {name}', { name: dirHandle.name }))
    } catch (err) {
      if ((err as any).name !== 'AbortError') {
        showError(t('Failed to select directory'), t('Please try again or download as ZIP instead.'))
      }
    }
  }

  /**
   * Word: HTML and pictures are made here in the browser, only the text goes to the
   * server (as for project folders); the result is a ZIP with the pictures in images/.
   */
  const convertWordFile = async (file: File) => {
    const base = file.name.replace(WORD_RX, '')
    try {
      info(t('Converting Word document'), file.name)
      // one topic per chapter, with a TOC (book / instance tree)
      const word = await expandWordFiles([file], [file.name])
      const upload = await buildUploadBundle(word.files, word.paths)
      if (upload.bundle.size > MAX_BUNDLE_BYTES) {
        throw new Error(t('The text of {name} is too large for the server ({size} MB).', { name: file.name, size: (upload.bundle.size / 1048576).toFixed(1) }))
      }
      const formData = new FormData()
      formData.append('bundle', upload.bundle, 'upload.zip')
      formData.append('format', format)
      formData.append('options', JSON.stringify({ ...options, copyImages: true }))
      let response: Response
      try {
        response = await fetch('/api/batch-convert', { method: 'POST', body: formData })
      } catch {
        throw new Error(t('The server did not answer.'))
      }
      if (!response.ok) {
        const text = await response.text()
        let message = `HTTP ${response.status}`
        try { message = JSON.parse(text).error || message } catch { if (text) message += `: ${text.slice(0, 200)}` }
        throw new Error(message)
      }
      const { zip, restored } = await restoreMedia(await response.blob(), upload.stubs)
      const url = URL.createObjectURL(zip)
      const a = document.createElement('a')
      a.href = url
      a.download = `${base}.zip`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      success(t('Conversion successful'), restored ? t('{name} converted with {count} pictures – {zip} downloaded.', { name: file.name, count: restored, zip: `${base}.zip` }) : t('{name} converted – {zip} downloaded.', { name: file.name, zip: `${base}.zip` }))
    } catch (error) {
      showError(t('Conversion failed'), error instanceof Error ? error.message : t('Unknown error occurred'))
    }
  }

  const convertSingleFile = async () => {
    if (!singleFile[0]) {
      warning(t('No file selected'), t('Please select a file to convert.'))
      return
    }

    if (WORD_RX.test(singleFile[0].name)) {
      await convertWordFile(singleFile[0])
      return
    }

    const formData = new FormData()
    formData.append('file', singleFile[0])
    formData.append('format', format)
    formData.append('options', JSON.stringify(options))

    try {
      const response = await fetch('/api/convert-file', {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || t('Conversion failed'))
      }

      // Server returns JSON with content; extract and create a blob
      const data = await response.json()
      const blob = new Blob([data.content], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = (data.filename as string) || `${singleFile[0].name.replace(/\.[^/.]+$/, '')}.${getFileExtension(format)}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      // Also download variables/glossary if provided
      if (data.variablesFile) {
        const varBlob = new Blob([data.variablesFile], { type: 'text/plain' })
        const varUrl = URL.createObjectURL(varBlob)
        const varA = document.createElement('a')
        varA.href = varUrl
        varA.download = format === 'writerside-markdown' ? 'v.list' : '_variables.adoc'
        document.body.appendChild(varA)
        varA.click()
        document.body.removeChild(varA)
        URL.revokeObjectURL(varUrl)
      }

      if (data.glossaryContent) {
        const glossBlob = new Blob([data.glossaryContent], { type: 'text/plain' })
        const glossUrl = URL.createObjectURL(glossBlob)
        const glossA = document.createElement('a')
        glossA.href = glossUrl
        glossA.download = 'glossary.adoc'
        document.body.appendChild(glossA)
        glossA.click()
        document.body.removeChild(glossA)
        URL.revokeObjectURL(glossUrl)
      }

      success(t('Conversion successful'), t('{name} has been converted successfully.', { name: singleFile[0].name }))
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t('Unknown error occurred')
      showError(t('Conversion failed'), errorMessage)
    }
  }

  const convertText = async () => {
    if (!inputText.trim()) {
      warning(t('No text entered'), t('Please enter some text to convert.'))
      return
    }

    try {
      const response = await fetch('/api/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: inputText,
          inputType: 'html',
          format,
          options,
        }),
      })

      if (!response.ok) {
        const errorData = await response.json()
        throw new Error(errorData.error || t('Conversion failed'))
      }

      const data = await response.json()
      
      // Download converted content
      const blob = new Blob([data.content], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `converted.${getFileExtension(format)}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      success(t('Conversion successful'), t('Your text has been converted successfully.'))
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t('Unknown error occurred')
      showError(t('Conversion failed'), errorMessage)
    }
  }

  /** Name of the result ZIP: Word document name, Flare project folder, or a generic name. */
  const archiveNameFor = (selected: File[]): string => {
    const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim()
    if (selected.length === 0) return 'converted-madcap-project'
    const words = selected.filter(f => WORD_RX.test(f.name))
    if (words.length === selected.length) {
      return words.length === 1 ? clean(words[0].name.replace(WORD_RX, '')) : 'converted-word-documents'
    }
    const tops = new Set(selected.map(f => relativePathOf(f)).filter(p => p.includes('/')).map(p => p.split('/')[0]))
    if (tops.size === 1) return `${clean([...tops][0])}-converted`
    return 'converted-madcap-project'
  }

  const convertBatchFiles = async () => {
    if (files.length === 0) {
      warning(t('No files selected'), t('Please select files to convert.'))
      return
    }

    try {
      // Create a progress session with accurate file count - with enhanced retry logic
      let sessionResponse: Response | undefined;
      let retryCount = 0;
      const maxRetries = 5; // Increased from 3 to 5
      let lastError: Error | null = null;
      let lastStatusCode: number | null = null;
      
      console.log(`🔄 Starting session creation with ${maxRetries} max retries for ${files.length} files`);
      
      while (retryCount < maxRetries) {
        try {
          console.log(`🔄 Session creation attempt ${retryCount + 1}/${maxRetries}`);
          
          sessionResponse = await fetch('/api/progress', {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'User-Agent': 'MadCapConverter/1.1.0'
            },
            body: JSON.stringify({ totalFiles: files.length })
          })
          
          lastStatusCode = sessionResponse.status;
          
          if (sessionResponse.ok) {
            console.log(`✅ Session creation succeeded on attempt ${retryCount + 1}`);
            break;
          }
          
          // Try to get error details from response
          let errorDetails = '';
          try {
            const errorText = await sessionResponse.text();
            errorDetails = errorText || `HTTP ${sessionResponse.status}`;
          } catch (textError) {
            errorDetails = `HTTP ${sessionResponse.status} (could not read error details)`;
          }
          
          console.warn(`⚠️ Session creation failed (attempt ${retryCount + 1}/${maxRetries}):`, {
            status: sessionResponse.status,
            statusText: sessionResponse.statusText,
            errorDetails,
            headers: Object.fromEntries(sessionResponse.headers.entries())
          });
          
          lastError = new Error(`HTTP ${sessionResponse.status}: ${errorDetails}`);
          
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));
          console.error(`❌ Session creation error (attempt ${retryCount + 1}/${maxRetries}):`, {
            error: lastError.message,
            stack: lastError.stack,
            name: lastError.name
          });
        }
        
        retryCount++;
        
        if (retryCount < maxRetries) {
          // Progressive backoff: 1s, 2s, 4s, 8s
          const delayMs = Math.min(1000 * Math.pow(2, retryCount - 1), 8000);
          console.log(`⏳ Waiting ${delayMs}ms before retry ${retryCount + 1}...`);
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }

      if (!sessionResponse || !sessionResponse.ok) {
        const errorMessage = lastError 
          ? `${lastError.message}` 
          : `HTTP ${lastStatusCode || 'unknown'} after ${maxRetries} attempts`;
          
        console.error('❌ All session creation attempts failed:', {
          attempts: maxRetries,
          lastError: lastError?.message,
          lastStatusCode,
          totalFiles: files.length
        });
        
        throw new Error(`Failed to create progress session: ${errorMessage}`);
      }

      const { sessionId: newSessionId } = await sessionResponse.json()
      console.log(`Progress session created successfully: ${newSessionId}`);
      
      // Update store with session ID and processing state
      setProcessingState({
        isProcessing: true,
        sessionId: newSessionId,
        currentFile: null,
        uploadProgress: 0
      })
      
      // No artificial delay needed - SessionReadyManager handles synchronization

      info(t('Starting conversion'), t('Converting {count} files...', { count: files.length }))

      // text files + picture stubs as one compressed bundle; pictures stay in the browser
      // (hosted functions take only a few MB per request)
      // Word documents become HTML + pictures here in the browser
      const expanded = await expandWordFiles(files, files.map(file => relativePathOf(file)))
      const upload = await buildUploadBundle(expanded.files, expanded.paths)
      if (upload.bundle.size > MAX_BUNDLE_BYTES) {
        throw new Error(
          t("The project's text files are {size} MB compressed, more than the server accepts ({max} MB). Convert it locally (npm run dev) or with the CLI: {cli}", {
            size: (upload.bundle.size / 1048576).toFixed(1),
            max: (MAX_BUNDLE_BYTES / 1048576).toFixed(1),
            cli: 'npx tsx src/flare2adoc/cli.ts <project> <out>',
          })
        )
      }
      const formData = new FormData()
      formData.append('bundle', upload.bundle, 'upload.zip')
      formData.append('format', format)
      formData.append('sessionId', newSessionId) // Pass session ID to API
      formData.append('options', JSON.stringify({
        ...options,
        preserveStructure,
        renameFiles,
        copyImages,
        recursive,
        useTargets: useTargets && hasTargets,
        keepConditions,
        snippetFiles,
        excludeConditions: selectedExcludeConditions,
        includeConditions: selectedIncludeConditions,
      }))

      console.log(`📦 Upload bundle: ${upload.textFiles} text files, ${upload.mediaFiles} media stubs, ${(upload.bundle.size / 1048576).toFixed(2)} MB`)
      let response: Response
      try {
        response = await fetch('/api/batch-convert', {
          method: 'POST',
          body: formData,
        })
      } catch (networkError) {
        // the browser only says "Load failed" / "Failed to fetch" when the server drops the request
        throw new Error(
          t('The server did not answer (upload {size} MB, {count} text files). Hosted functions stop at about 4.5 MB and 60 s; drop the project folder without Output, or convert locally.', {
            size: (upload.bundle.size / 1048576).toFixed(1),
            count: upload.textFiles,
          })
        )
      }

      if (!response.ok) {
        const text = await response.text()
        let message = `HTTP ${response.status}`
        try { message = JSON.parse(text).error || message } catch { if (text) message += `: ${text.slice(0, 200)}` }
        throw new Error(message)
      }

      // Check for preflight warnings in headers
      const resourceStatusHeader = response.headers.get('X-Resource-Status')
      if (resourceStatusHeader) {
        try {
          const resourceStatus = JSON.parse(resourceStatusHeader)
          if (resourceStatus.preflightWarnings && resourceStatus.preflightWarnings.length > 0) {
            console.log('⚠️ Preflight warnings detected:', resourceStatus.preflightWarnings)
            
            // Persist warnings and show high-visibility modal
            setPreflightWarnings(resourceStatus.preflightWarnings)
            setShowPreflightModal(true)
            // Also show a compact toast
            info(t('Preflight: {count} notice(s)', { count: resourceStatus.preflightWarnings.length }), t('Click to view details in the modal.'))
            
            // Log individual warnings
            resourceStatus.preflightWarnings.forEach((warning: string, index: number) => {
              console.log(`⚠️ Warning ${index + 1}: ${warning}`)
            })
          }
        } catch (error) {
          console.warn('Failed to parse resource status header:', error)
        }
      }

      // put the real pictures back in place of the stubs
      const { zip: blob, restored } = await restoreMedia(await response.blob(), upload.stubs)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${outputFolderName.trim() || archiveNameFor(files)}.zip`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      // The ZIP is the result: finish here. Live progress (SSE) may never report completion
      // on hosted functions, where the progress stream can run on another instance.
      if (useConversionStore.getState().isProcessing) {
        success(
          t('Conversion completed'),
          restored
            ? t('{count} text files converted, {pictures} pictures added – {zip} downloaded.', { count: upload.textFiles, pictures: restored, zip: `${outputFolderName.trim() || archiveNameFor(files)}.zip` })
            : t('{count} text files converted – {zip} downloaded.', { count: upload.textFiles, zip: `${outputFolderName.trim() || archiveNameFor(files)}.zip` })
        )
      }
      setProcessingState({
        isProcessing: false,
        sessionId: null,
        currentFile: null,
        uploadProgress: 100,
        completedFiles: files.length
      })
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t('Unknown error occurred')
      showError(t('Batch conversion failed'), errorMessage)
      
      // Reset processing state on error
      setProcessingState({
        isProcessing: false,
        sessionId: null,
        currentFile: null,
        uploadProgress: 0,
        completedFiles: 0
      })
    }
  }

  const getFileExtension = (format: string): string => {
    switch (format) {
      case 'asciidoc':
        return 'adoc'
      case 'writerside-markdown':
        return 'md'
      default:
        return 'txt'
    }
  }

  // Check if files contain MadCap content and trigger condition analysis
  const handleBatchFilesChange = async (newFiles: File[]) => {
    console.log('handleBatchFilesChange called with', newFiles.length, 'files')
    setFiles(newFiles)
    if (!outputNameEdited) setOutputFolderName(archiveNameFor(newFiles))
    
    if (newFiles.length === 0) {
      return
    }

    // Topics without the Flare project files: TOCs, variables and glossaries are missing.
    // A browser cannot reach the parent folder of a dropped folder, so only a hint is possible.
    const relPaths = newFiles.map(f => relativePathOf(f))
    const hasTopics = relPaths.some(p => /\.html?$/i.test(p))
    const hasProjectFiles = relPaths.some(p => /\.(fltoc|flvar|flglo|flprj)$/i.test(p))
    if (hasTopics && !hasProjectFiles) {
      warning(
        t('Project folder missing'),
        t('Only topics were dropped (e.g. the Content folder). Without the Project folder there are no books per TOC, no variable values and no glossary. Drop the whole Flare project folder (with Content and Project) instead.'),
        15000
      )
    }
    
    // Debug: Log file details
    console.log('Files:', newFiles.map(f => ({ name: f.name, type: f.type, size: f.size })))
    
    // Check if any files are MadCap files (HTML/HTM with MadCap content)
    const madCapFiles = newFiles.filter(file => {
      const hasValidExtension = file.name.endsWith('.html') || file.name.endsWith('.htm') || file.name.endsWith('.flsnp')
      const hasValidType = !file.type || file.type === '' || file.type.includes('text/html') || file.type.includes('text/plain')
      console.log(`File ${file.name}: extension=${hasValidExtension}, type="${file.type}", validType=${hasValidType}`)
      return hasValidExtension && hasValidType
    })
    
    console.log('MadCap files found:', madCapFiles.length)
    
    if (madCapFiles.length > 0) {
      info(t('MadCap files detected'), t('Analyzing {count} files for conditions...', { count: madCapFiles.length }))
      
      // Trigger condition analysis
      try {
        console.log('Calling analyzeConditions...')
        await analyzeConditions()
        console.log('analyzeConditions completed')
      } catch (error) {
        console.error('Failed to analyze conditions:', error)
        showError(t('Analysis failed'), t('Could not analyze MadCap conditions'))
      }
    } else {
      console.log('No MadCap files detected in the upload')
    }
  }

  // Handle condition modal confirmation
  const handleConditionSelection = (conditions: { excludeConditions: string[], includeConditions: string[] }) => {
    setSelectedConditions(conditions)
    setShowConditionModal(false)
    
    if (conditions.excludeConditions.length > 0 || conditions.includeConditions.length > 0) {
      success(
        t('Conditions selected'),
        t('Excluding {excluded} and including {included} conditions', { excluded: conditions.excludeConditions.length, included: conditions.includeConditions.length })
      )
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-background to-muted/20">
      <div className="container mx-auto p-6 max-w-7xl">
        <header className="mb-8 text-center">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <Image 
                src="/images/logo.png"
                alt="MadCap Converter Logo" 
                width={40} 
                height={40}
                className="rounded-lg"
              />
              <h1 className="text-4xl font-bold bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
                MadCap Converter
              </h1>
              <span className="self-end mb-1 text-xs text-muted-foreground" title={t('Version (build)')}>
                v{appVersion}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <LanguageSwitch />
              <HelpDialog />
              <ThemeToggle />
            </div>
          </div>
          <p className="text-muted-foreground text-lg">
            {t('Turn MadCap Flare projects and Word documents into AsciiDoc books or Writerside help modules – with variables, snippets, glossaries, conditions and TOCs kept intact')}
          </p>
        </header>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t('Output Format')}</CardTitle>
              <CardDescription>{t('Select the target format for conversion')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Select value={format} onValueChange={(value: any) => setFormat(value)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="asciidoc">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4" />
                      <span>AsciiDoc</span>
                    </div>
                  </SelectItem>
                  <SelectItem value="writerside-markdown">
                    <div className="flex items-center gap-2">
                      <FileCode className="h-4 w-4" />
                      <span>Writerside Markdown</span>
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="single">{t('Single File')}</TabsTrigger>
              <TabsTrigger value="batch">{t('Batch Conversion')}</TabsTrigger>
              <TabsTrigger value="text">{t('Text Input')}</TabsTrigger>
            </TabsList>

            <TabsContent value="single" className="space-y-4">
              <FileUploadZone
                title={t('Single File Conversion')}
                description={t('Convert a single HTML, HTM, DOCX, or MadCap file')}
                files={singleFile}
                onFilesChange={setSingleFile}
                onFolderDrop={(folderFiles) => {
                  setActiveTab('batch')
                  handleBatchFilesChange(folderFiles)
                  info(t('Folder moved to Batch Conversion'), t('{count} files from the dropped folder are ready for batch conversion.', { count: folderFiles.length }))
                }}
                accept=".html,.htm,.docx,.flsnp"
                hint={t('Supported: HTML, HTM, DOCX, FLSNP')}
              />
              
              <div className="flex justify-end">
                <Button 
                  size="lg" 
                  onClick={convertSingleFile}
                  disabled={singleFile.length === 0 || isProcessing}
                  className="min-w-[200px]"
                >
                  {isProcessing ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2" />
                      {t('Converting...')}
                    </>
                  ) : (
                    <>
                      <Play className="mr-2 h-4 w-4" />
                      {t('Convert File')}
                    </>
                  )}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="batch" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>{t('Batch Options')}</CardTitle>
                  <CardDescription>{t('Configure how files are processed')}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex items-center space-x-2">
                      <Switch
                        id="preserve-structure"
                        checked={preserveStructure}
                        onCheckedChange={setPreserveStructure}
                      />
                      <Label htmlFor="preserve-structure">{t('Preserve folder structure')}</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Switch
                        id="rename-files"
                        checked={renameFiles}
                        onCheckedChange={setRenameFiles}
                      />
                      <Label htmlFor="rename-files">{t('Rename files (remove spaces)')}</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Switch
                        id="copy-images"
                        checked={copyImages}
                        onCheckedChange={setCopyImages}
                      />
                      <Label htmlFor="copy-images">{t('Copy images')}</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Switch
                        id="recursive"
                        checked={recursive}
                        onCheckedChange={setRecursive}
                      />
                      <Label htmlFor="recursive">{t('Include subfolders')}</Label>
                    </div>
                    {hasTargets && (
                      <div className="col-span-2 space-y-1">
                        <div className="flex items-center space-x-2">
                          <Switch id="use-targets" checked={useTargets} onCheckedChange={setUseTargets} />
                          <Label htmlFor="use-targets">{t('One output per Flare target')}</Label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t("Each target's conditions, master TOC and variables apply; the result of every target goes into its own folder.")}
                        </p>
                      </div>
                    )}
                      <div className="col-span-2 space-y-1">
                        <div className="flex items-center space-x-2">
                          <Switch id="keep-conditions" checked={keepConditions} onCheckedChange={setKeepConditions} />
                          <Label htmlFor="keep-conditions">{t('Keep conditions')}</Label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t('Topics are written once; conditional content keeps its condition (AsciiDoc: ifndef/endif, each book sets the attributes; Writerside: instance filters, one instance per target or TOC).')}
                        </p>
                      </div>
                      <div className="col-span-2 space-y-1">
                        <div className="flex items-center space-x-2">
                          <Switch id="snippet-files" checked={snippetFiles} onCheckedChange={setSnippetFiles} />
                          <Label htmlFor="snippet-files">{t('Snippets as separate files')}</Label>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t('Snippet blocks are written once and included (AsciiDoc: include::, Writerside: include element). Snippets with headings, anchors or links, and snippets inside lists or tables, are inserted in place.')}
                        </p>
                      </div>
                  </div>
                  
                  <div className="space-y-2">
                    <Label htmlFor="output-folder">{t('Output folder name')}</Label>
                    <Input
                      id="output-folder"
                      value={outputFolderName}
                      onChange={(e) => {
                        setOutputFolderName(e.target.value)
                        setOutputNameEdited(e.target.value.trim() !== '')
                      }}
                      placeholder="converted-madcap-project"
                    />
                  </div>
                </CardContent>
              </Card>

              <FileUploadZone
                title={t('Batch File Conversion')}
                description={t('Convert multiple files or entire folders')}
                files={files}
                onFilesChange={handleBatchFilesChange}
                multiple
                isFolder
                accept=".html,.htm,.docx,.flsnp"
                hint={t('Select entire MadCap project folder or multiple files')}
              />
              
              <div className="flex justify-end">
                <Button 
                  size="lg" 
                  onClick={convertBatchFiles}
                  disabled={files.length === 0 || isProcessing}
                  className="min-w-[200px]"
                >
                  {isProcessing ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2" />
                      {t('Converting...')}
                    </>
                  ) : (
                    <>
                      <Play className="mr-2 h-4 w-4" />
                      {t('Convert Batch')}
                    </>
                  )}
                </Button>
              </div>
            </TabsContent>

            <TabsContent value="text" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>{t('Text Input')}</CardTitle>
                  <CardDescription>{t('Paste HTML or text content to convert')}</CardDescription>
                </CardHeader>
                <CardContent>
                  <textarea
                    className="w-full h-64 p-3 border rounded-md bg-background resize-y"
                    placeholder={t('Paste your HTML or text content here...')}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                  />
                </CardContent>
              </Card>
              
              <div className="flex justify-end">
                <Button 
                  size="lg" 
                  onClick={convertText}
                  disabled={!inputText.trim() || isProcessing}
                  className="min-w-[200px]"
                >
                  {isProcessing ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2" />
                      {t('Converting...')}
                    </>
                  ) : (
                    <>
                      <Play className="mr-2 h-4 w-4" />
                      {t('Convert Text')}
                    </>
                  )}
                </Button>
              </div>
            </TabsContent>
          </Tabs>

          {preferences.showAdvancedOptions && (
            <Card>
              <CardHeader>
                <CardTitle>{t('Advanced Options')}</CardTitle>
                <CardDescription>{t('Fine-tune conversion settings')}</CardDescription>
              </CardHeader>
              <CardContent>
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="general">
                    <AccordionTrigger>
                      <div className="flex items-center gap-2">
                        <Settings className="h-4 w-4" />
                        {t('General Options')}
                      </div>
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-4">
                        <div className="flex items-center space-x-2">
                          <Switch
                            id="preserve-formatting"
                            checked={options.preserveFormatting}
                            onCheckedChange={(checked) => updateOptions({ preserveFormatting: checked })}
                          />
                          <Label htmlFor="preserve-formatting">{t('Preserve formatting')}</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <Switch
                            id="include-metadata"
                            checked={options.includeMetadata}
                            onCheckedChange={(checked) => updateOptions({ includeMetadata: checked })}
                          />
                          <Label htmlFor="include-metadata">{t('Include metadata')}</Label>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  
                  <VariableOptions />
                  <GlossaryOptions />
                  
                  {format === 'asciidoc' && <AsciidocOptions />}
                  {format === 'writerside-markdown' && <MarkdownOptions />}
                </Accordion>
              </CardContent>
            </Card>
          )}

          {/* Progress Tracker */}
          {sessionId && isProcessing && (
            <ProgressTracker
              sessionId={sessionId}
              mode="detailed"
              showFileList={true}
              showStatistics={true}
              showConnectionStatus={true}
              onComplete={() => {
                success(t('Conversion completed'), t('All files have been processed successfully!'))
                setProcessingState({
                  isProcessing: false,
                  sessionId: null,
                  currentFile: null,
                  uploadProgress: 100,
                  completedFiles: files.length
                })
              }}
              onError={(error) => {
                showError(t('Conversion error'), error)
                // Clear session on error to prevent reconnection attempts
                setProcessingState({
                  isProcessing: false,
                  sessionId: null,
                  currentFile: null,
                  uploadProgress: 0,
                  completedFiles: 0
                })
              }}
            />
          )}

          <div className="flex justify-center">
            <Button
              variant="outline"
              onClick={toggleAdvancedOptions}
              className="min-w-[200px]"
            >
              {preferences.showAdvancedOptions ? t('Hide Advanced Options') : t('Show Advanced Options')}
            </Button>
          </div>
        </div>

        {/* MadCap Condition Selection Modal */}
        <ConditionSelectionModal
          isOpen={showConditionModal}
          onClose={() => setShowConditionModal(false)}
          onConfirm={handleConditionSelection}
          analysisResult={conditionAnalysisResult}
          isLoading={isAnalyzingConditions}
        />
      </div>

      {/* Preflight Warnings Modal */}
      <Dialog open={showPreflightModal} onOpenChange={setShowPreflightModal}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-yellow-600" />
              {t('Preflight warnings detected')}
            </DialogTitle>
            <DialogDescription>
              {t('Some expected MadCap resources were not found in your upload. This can result in empty glossary or variables.')}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 mt-2">
            {preflightWarnings.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('No details available.')}</p>
            ) : (
              <ul className="list-disc pl-6 space-y-2">
                {preflightWarnings.map((w, i) => (
                  <li key={i} className="text-sm">{w}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-4 text-sm">
            <p className="font-medium mb-1">{t('How to fix')}</p>
            <ul className="list-disc pl-6 space-y-1 text-muted-foreground">
              <li>{t('Upload your full Flare project, including')} <code>Project/Glossaries/*.flglo</code> {t('and')} <code>Project/VariableSets/*.flvar</code>.</li>
              <li>{t('Alternatively set')} <code>asciidocOptions.glossaryOptions.glossaryPath</code> {t('and')} <code>variableOptions.flvarFiles</code> {t('explicitly.')}</li>
            </ul>
            <div className="mt-3 flex gap-3">
              <a
                className="text-blue-600 hover:underline text-sm"
                href="https://github.com/wombat-26/madcap-converter#multiple-output-formats"
                target="_blank" rel="noreferrer"
              >
                {t('Docs: Glossary generation')}
              </a>
              <a
                className="text-blue-600 hover:underline text-sm"
                href="https://github.com/wombat-26/madcap-converter#advanced-processing-capabilities"
                target="_blank" rel="noreferrer"
              >
                {t('Docs: Variable extraction')}
              </a>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
