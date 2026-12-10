"use client"

import React, { useCallback, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { Upload, FolderOpen, FileText, X, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useNotificationStore } from '@/stores/useNotificationStore'
import { processDraggedItems, supportsFolderDragAndDrop, relativePathOf } from '@/lib/folder-utils'
import { t, useT } from '@/lib/i18n'

const fromFolder = (list: File[]) => list.some((f) => relativePathOf(f).includes('/'))

/**
 * Loose files add up; a folder (a project) is never mixed with anything else:
 * when the old or the new selection comes from a folder, the new one replaces the old one.
 */
export function mergeSelection(current: File[], incoming: File[]): File[] {
  if (current.length === 0 || fromFolder(current) || fromFolder(incoming)) return incoming
  return [...current, ...incoming]
}

interface FileUploadZoneProps {
  title: string
  description: string
  multiple?: boolean
  accept?: string
  files: File[]
  onFilesChange: (files: File[]) => void
  isFolder?: boolean
  className?: string
  disabled?: boolean
  hint?: string
  /**
   * Called when a folder is dropped on a single-file zone. Receives all files of the
   * folder (with relative paths), e.g. to hand them over to the batch conversion.
   */
  onFolderDrop?: (files: File[]) => void
}

export function FileUploadZone({
  title,
  description,
  multiple = false,
  accept,
  files,
  onFilesChange,
  isFolder = false,
  className,
  disabled = false,
  hint,
  onFolderDrop
}: FileUploadZoneProps) {
  const [isDragging, setIsDragging] = useState(false)
  const [isProcessingFolder, setIsProcessingFolder] = useState(false)
  const { addNotification } = useNotificationStore()
  const tr = useT()

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }, [])

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)

    const items = e.dataTransfer.items
    const droppedFiles = Array.from(e.dataTransfer.files)

    // Check if this is a folder drop and browser supports folder processing
    const hasFolderItems = Array.from(items).some(item => {
      const entry = item.webkitGetAsEntry?.()
      return entry && entry.isDirectory
    })

    if (hasFolderItems && supportsFolderDragAndDrop()) {
      // Process folder drop with proper file counting
      setIsProcessingFolder(true)
      
      try {
        addNotification({
          type: 'info',
          title: t('Processing folder'),
          message: t('Analyzing folder contents...'),
          duration: 3000,
        })

        // Folder zones take the whole folder (images, variables, snippets, TOCs and styles
        // are needed for the conversion), like a folder chosen with the Browse button.
        // A single-file zone hands a dropped folder over to onFolderDrop.
        const takesFolder = isFolder || (!multiple && !!onFolderDrop)
        const result = await processDraggedItems(items, takesFolder ? undefined : accept)

        if (!isFolder && !multiple) {
          if (onFolderDrop && result.files.length > 0) {
            onFolderDrop(result.files)
            return
          }
          addNotification({
            type: 'warning',
            title: t('Folder dropped'),
            message: t('Folders can only be converted in the Batch Conversion tab.'),
          })
          return
        }
        
        if (result.errors.length > 0) {
          console.warn('Folder processing errors:', result.errors)
        }

        if (result.files.length === 0) {
          addNotification({
            type: 'warning',
            title: t('No valid files found'),
            message: t('The folder does not contain any supported files.'),
          })
          return
        }

        if (result.invalidFiles.length > 0) {
          addNotification({
            type: 'warning',
            title: t('Some files skipped'),
            message: t('Skipped {skipped} unsupported files. Processing {count} valid files.', { skipped: result.invalidFiles.length, count: result.validCount }),
          })
        }

        if (multiple) {
          onFilesChange(mergeSelection(files, result.files))
          addNotification({
            type: 'success',
            title: t('Folder processed'),
            message: t('{count} files from the folder are ready (replacing the previous selection).', { count: result.files.length }),
          })
        } else {
          onFilesChange([result.files[0]])
          addNotification({
            type: 'success',
            title: t('File ready'),
            message: t('{name} is ready for conversion.', { name: result.files[0].name }),
          })
        }
        
        return
      } catch (error) {
        console.error('Folder processing failed:', error)
        addNotification({
          type: 'error',
          title: t('Folder processing failed'),
          message: t('Failed to process the dropped folder. Please try selecting files manually.'),
        })
        return
      } finally {
        setIsProcessingFolder(false)
      }
    }

    // Fallback: Handle as regular file drop
    if (isFolder && items.length > 0 && droppedFiles.length === 0) {
      // Folder was dropped but browser doesn't support folder drops
      addNotification({
        type: 'warning',
        title: t('Folder drag not supported'),
        message: t('Please use the "Browse" button to select a folder instead of dragging it.'),
        duration: 8000,
      })
      return
    }

    if (droppedFiles.length === 0) {
      return
    }

    if (!multiple && droppedFiles.length > 1) {
      addNotification({
        type: 'warning',
        title: t('Multiple files not allowed'),
        message: t('Please select only one file.'),
      })
      return
    }

    // Validate file types if accept is specified (only for single file mode or non-folder uploads)
    if (accept && !isFolder) {
      const acceptedTypes = accept.split(',').map(t => t.trim())
      const invalidFiles = droppedFiles.filter(file => {
        // Skip files without extensions (likely folders or system files)
        const fileNameParts = file.name.split('.')
        if (fileNameParts.length < 2) {
          return false // Allow files without extensions for folder uploads
        }
        
        const fileExt = `.${fileNameParts.pop()?.toLowerCase()}`
        return !acceptedTypes.some(type => {
          if (type.startsWith('.')) {
            return fileExt === type.toLowerCase()
          }
          return file.type.startsWith(type)
        })
      })

      if (invalidFiles.length > 0) {
        addNotification({
          type: 'warning',
          title: t('Some files skipped'),
          message: t('Skipped unsupported files: {names}. Only supported files will be processed.', { names: invalidFiles.map(f => f.name).join(', ') }),
        })
        
        // Filter out invalid files but continue with valid ones
        const validFiles = droppedFiles.filter(file => !invalidFiles.includes(file))
        if (validFiles.length === 0) {
          addNotification({
            type: 'error',
            title: t('No valid files'),
            message: t('No supported files found in the selection.'),
          })
          return
        }
        
        // Continue with only valid files
        if (multiple) {
          onFilesChange(mergeSelection(files, validFiles))
          addNotification({
            type: 'success',
            title: t('Valid files added'),
            message: t('Added {count} valid file(s) for conversion.', { count: validFiles.length }),
          })
        } else {
          onFilesChange([validFiles[0]])
          addNotification({
            type: 'success',
            title: t('File ready'),
            message: t('{name} is ready for conversion.', { name: validFiles[0].name }),
          })
        }
        return
      }
    }

    if (multiple) {
      onFilesChange(mergeSelection(files, droppedFiles))
      addNotification({
        type: 'success',
        title: t('Files added'),
        message: t('Added {count} file(s) for conversion.', { count: droppedFiles.length }),
      })
    } else {
      onFilesChange([droppedFiles[0]])
      addNotification({
        type: 'success',
        title: t('File ready'),
        message: t('{name} is ready for conversion.', { name: droppedFiles[0].name }),
      })
    }
  }, [isFolder, multiple, accept, files, onFilesChange, addNotification, isProcessingFolder, onFolderDrop])

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files
    if (!selectedFiles || selectedFiles.length === 0) {
      return
    }

    const fileArray = Array.from(selectedFiles)
    
    if (multiple) {
      onFilesChange(mergeSelection(files, fileArray))
      addNotification({
        type: 'success',
        title: isFolder ? t('Folder loaded') : t('Files added'),
        message: isFolder 
          ? t('Successfully loaded folder with {count} files.', { count: fileArray.length })
          : t('Added {count} file(s) for conversion.', { count: fileArray.length }),
      })
    } else {
      onFilesChange([fileArray[0]])
      addNotification({
        type: 'success',
        title: t('File ready'),
        message: t('{name} is ready for conversion.', { name: fileArray[0].name }),
      })
    }

    // Reset input value to allow selecting the same file again
    e.target.value = ''
  }, [multiple, isFolder, files, onFilesChange, addNotification])

  const removeFile = useCallback((fileName: string) => {
    onFilesChange(files.filter(f => f.name !== fileName))
  }, [files, onFilesChange])

  const clearAll = useCallback(() => {
    onFilesChange([])
  }, [onFilesChange])

  const totalSize = files.reduce((acc, file) => acc + file.size, 0)
  const totalSizeMB = (totalSize / 1024 / 1024).toFixed(2)

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className={cn(
            "border-2 border-dashed rounded-lg p-8 text-center transition-all",
            isDragging ? "border-primary bg-primary/5" : "hover:border-primary",
            disabled && "opacity-50 cursor-not-allowed",
            isProcessingFolder && "border-amber-400 bg-amber-50 dark:bg-amber-950/20"
          )}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
        >
          {isProcessingFolder ? (
            <Loader2 className="mx-auto h-12 w-12 text-amber-600 mb-4 animate-spin" />
          ) : isFolder ? (
            <FolderOpen className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
          ) : (
            <Upload className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
          )}
          
          <Label htmlFor={`file-input-${title.replace(/\s+/g, '-')}`} className="cursor-pointer">
            <p className="text-sm text-muted-foreground mb-2">
              {isProcessingFolder 
                ? tr('Processing folder contents...')
                : isFolder 
                  ? tr('Drag and drop a folder here, or click to browse')
                  : multiple
                    ? tr('Drag and drop files here, or click to browse')
                    : tr('Drag and drop a file here, or click to browse')
              }
            </p>
            {hint && !isProcessingFolder && (
              <p className="text-xs text-muted-foreground">{hint}</p>
            )}
          </Label>
          
          <Input
            id={`file-input-${title.replace(/\s+/g, '-')}`}
            type="file"
            className="hidden"
            onChange={handleFileSelect}
            multiple={multiple}
            accept={accept}
            disabled={disabled}
            {...(isFolder && { webkitdirectory: '', directory: '' } as any)}
          />
        </div>

        {files.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">
                {files.length === 1
                  ? tr('1 file selected ({size} MB)', { size: totalSizeMB })
                  : tr('{count} files selected ({size} MB)', { count: files.length, size: totalSizeMB })}
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={clearAll}
                className="text-destructive hover:text-destructive"
              >
                {tr('Clear all')}
              </Button>
            </div>
            
            <div className="max-h-48 overflow-y-auto space-y-1">
              {files.map((file) => (
                <div
                  key={file.name}
                  className="flex items-center justify-between p-2 rounded-lg bg-muted/50 group"
                >
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                    <span className="text-sm truncate" title={file.name}>
                      {file.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={() => removeFile(file.name)}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}