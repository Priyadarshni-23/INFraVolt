import { useEffect, useMemo, useState } from 'react'
import {
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Filter,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import { useAuth } from '../../contexts/useAuth.js'
import {
  canUserDeleteDocument,
  canUserReadDocument,
  canUserUploadDocument,
  checkDocumentPermission,
  deleteDocument,
  DOCUMENT_CATEGORIES,
  filterDocuments,
  subscribeDocuments,
  uploadDocument,
} from '../../services/firebase/documentService.js'

export default function DocumentManagerModule({
  entityType = null,
  entityId = null,
  entityName = '',
  targetUserUid = null,
  notify = null,
  isEmbedded = false,
}) {
  const { user } = useAuth()
  const [documents, setDocuments] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [isUploading, setIsUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [selectedDoc, setSelectedDoc] = useState(null)
  const [previewDoc, setPreviewDoc] = useState(null)
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [deleteConfirmDoc, setDeleteConfirmDoc] = useState(null)

  // Default Category derived from entityType
  const defaultCategory = useMemo(() => {
    return entityType === 'infrastructure'
      ? 'Infrastructure Documents'
      : entityType === 'projects'
        ? 'Project Documents'
        : entityType === 'surveys'
          ? 'Survey Evidence'
          : 'General Documents'
  }, [entityType])

  // Upload Form State
  const [uploadFile, setUploadFile] = useState(null)
  const [uploadCategory, setUploadCategory] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [uploadError, setUploadError] = useState('')

  const activeUploadCategory = uploadCategory || defaultCategory

  useEffect(() => {
    const filterOptions = {}
    if (entityType) filterOptions.entityType = entityType
    if (entityId) filterOptions.entityId = entityId
    if (user) filterOptions.currentUser = user

    const unsubscribe = subscribeDocuments(
      filterOptions,
      (docs) => {
        setDocuments(docs || [])
        setLoading(false)
      },
      (err) => {
        console.warn('[DocumentManagerModule] Document subscription error:', err)
        setLoading(false)
      }
    )

    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [entityType, entityId, user])

  const filteredDocs = useMemo(() => {
    const filtered = filterDocuments(documents, {
      search,
      category: categoryFilter,
      entityType: entityType || 'All',
      entityId: entityId || '',
    })
    return filtered.filter((doc) => canUserReadDocument(doc, user))
  }, [documents, search, categoryFilter, entityType, entityId, user])

  const handlePreview = (doc) => {
    const perm = checkDocumentPermission(doc, user, 'preview')
    if (!perm.allowed) {
      notify?.(perm.reason || 'Access denied: You are not authorized to preview this document.')
      return
    }
    setPreviewDoc(doc)
  }

  const handleFileChange = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      setUploadFile(file)
      setUploadError('')
    }
  }

  const handleUploadSubmit = async (e) => {
    e.preventDefault()
    if (!uploadFile) {
      setUploadError('Please select a file to upload.')
      return
    }

    setIsUploading(true)
    setUploadProgress(0)
    setUploadError('')

    try {
      const confirmedTargetUid = targetUserUid || (entityType === 'general' && entityId && entityId !== 'DOC-GEN' ? entityId : null)

      const created = await uploadDocument({
        file: uploadFile,
        entityType: entityType || 'general',
        entityId: entityId || 'DOC-GEN',
        category: activeUploadCategory,
        description: uploadDescription,
        targetUserUid: confirmedTargetUid,
        currentUser: user,
        onProgress: (p) => setUploadProgress(p.percentage),
      })

      setUploadProgress(100)
      setIsUploading(false)
      setUploadModalOpen(false)
      setUploadFile(null)
      setUploadCategory('')
      setUploadDescription('')
      notify?.(`Document "${created.filename}" uploaded successfully.`)
    } catch (err) {
      setIsUploading(false)
      setUploadProgress(0)
      setUploadError(err.message || 'Failed to upload document.')
    }
  }

  const handleDelete = async (doc) => {
    try {
      await deleteDocument(doc.documentId || doc.id, user)
      setDeleteConfirmDoc(null)
      if (selectedDoc?.id === doc.id) setSelectedDoc(null)
      notify?.(`Document "${doc.filename}" was deleted successfully.`)
    } catch (err) {
      notify?.(err.message || 'Unable to delete document.')
    }
  }

  const getDocIcon = (mimeType) => {
    if (!mimeType) return FileText
    if (mimeType.includes('pdf')) return FileText
    if (mimeType.includes('image')) return ImageIcon
    if (mimeType.includes('sheet') || mimeType.includes('excel')) return FileSpreadsheet
    return FileCheck2
  }

  const canUpload = canUserUploadDocument(user, entityType || 'general')

  return (
    <div className={`document-manager ${isEmbedded ? 'embedded' : 'dashboard-stack'}`}>
      {!isEmbedded && (
        <div className="panel-heading" style={{ marginBottom: 0 }}>
          <div>
            <div className="eyebrow">DOCUMENT & EVIDENCE VAULT</div>
            <h2>Engineering Records & Evidence ({filteredDocs.length})</h2>
            <p>Access authorized engineering drawings, inspection logs, survey photos, and safety records.</p>
          </div>
          {canUpload && (
            <button
              className="primary-button"
              onClick={() => {
                setUploadModalOpen(true)
                setUploadError('')
              }}
            >
              <Plus size={16} /> Upload Document
            </button>
          )}
        </div>
      )}

      {/* Toolbar */}
      <section className="panel" style={{ padding: isEmbedded ? '16px' : '20px', marginTop: isEmbedded ? '0' : '16px' }}>
        <div className="table-toolbar" style={{ marginBottom: 0 }}>
          <label className="table-search">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search documents by name, description, or uploader…"
            />
          </label>
          <div className="table-filters">
            <label>
              <Filter size={15} />
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="All">All Categories</option>
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>
            {isEmbedded && canUpload && (
              <button
                className="primary-button"
                style={{ padding: '8px 14px', fontSize: '13px' }}
                onClick={() => {
                  setUploadModalOpen(true)
                  setUploadError('')
                }}
              >
                <Plus size={15} /> Upload
              </button>
            )}
          </div>
        </div>

        {/* Document List Table */}
        <div className="table-scroll" style={{ marginTop: '16px' }}>
          <table>
            <thead>
              <tr>
                <th>Document Name</th>
                <th>Category</th>
                {!entityType && <th>Related Entity</th>}
                <th>Size</th>
                <th>Uploaded By</th>
                <th>Date</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                    Loading documents…
                  </td>
                </tr>
              ) : filteredDocs.length > 0 ? (
                filteredDocs.map((doc) => {
                  const Icon = getDocIcon(doc.mimeType)
                  const sizeKb = Math.round((doc.fileSize || 0) / 1024)
                  const sizeStr = sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`
                  const canRead = canUserReadDocument(doc, user)
                  const canDelete = canUserDeleteDocument(doc, user)
                  const dateStr = doc.uploadedAt ? new Date(doc.uploadedAt).toLocaleDateString() : 'Recent'

                  return (
                    <tr key={doc.documentId || doc.id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span style={{ color: 'var(--forest)' }}><Icon size={18} /></span>
                          <div>
                            <b style={{ display: 'block', color: 'var(--text-main)', fontSize: '14px' }}>
                              {doc.filename || doc.originalFilename}
                            </b>
                            {doc.description && (
                              <small style={{ color: 'var(--text-muted)', fontSize: '12px' }}>{doc.description}</small>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="type-cell" style={{ fontSize: '12px' }}>{doc.category}</span>
                      </td>
                      {!entityType && (
                        <td>
                          <span style={{ fontSize: '13px' }}>
                            {doc.relatedEntityType}: <b>{doc.relatedEntityId}</b>
                          </span>
                        </td>
                      )}
                      <td>{sizeStr}</td>
                      <td>{doc.uploadedByName || 'Engineer'}</td>
                      <td>{dateStr}</td>
                      <td style={{ textAlign: 'right' }}>
                        <div className="row-actions" style={{ justifyContent: 'flex-end', gap: '6px' }}>
                          {canRead && doc.downloadURL && (
                            <button
                              className="icon-button"
                              title="Preview"
                              aria-label={`Preview ${doc.filename}`}
                              onClick={() => handlePreview(doc)}
                            >
                              <Eye size={15} />
                            </button>
                          )}
                          {canRead && doc.downloadURL && (
                            <a
                              href={doc.downloadURL}
                              download={doc.filename}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="icon-button"
                              title="Download"
                              aria-label={`Download ${doc.filename}`}
                            >
                              <Download size={15} />
                            </a>
                          )}
                          {canDelete && (
                            <button
                              className="icon-button"
                              style={{ color: '#dc2626' }}
                              title="Delete Document"
                              aria-label={`Delete ${doc.filename}`}
                              onClick={() => setDeleteConfirmDoc(doc)}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                    <UploadCloud size={32} style={{ margin: '0 auto 8px', opacity: 0.4 }} />
                    <b style={{ display: 'block' }}>No documents uploaded yet</b>
                    <span style={{ fontSize: '13px' }}>
                      {canUpload ? 'Upload inspection reports, photos, drawings or safety notes.' : 'No documents available for this view.'}
                    </span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Upload Modal */}
      {uploadModalOpen && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !isUploading && setUploadModalOpen(false)}>
          <div className="portal-modal" role="dialog" aria-modal="true" style={{ maxWidth: '540px' }}>
            <div className="modal-header">
              <div>
                <div className="eyebrow">NEW DOCUMENT UPLOAD</div>
                <h2>Attach Engineering Record</h2>
                {entityId && <small style={{ color: 'var(--text-muted)' }}>Target: {entityType} · {entityName || entityId}</small>}
              </div>
              <button className="icon-button" aria-label="Close" disabled={isUploading} onClick={() => setUploadModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit}>
              <div className="modal-fields">
                <label className="form-field">
                  <span>Select File (PDF, Image, Word, Excel up to 15MB)</span>
                  <input
                    type="file"
                    required
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx"
                    onChange={handleFileChange}
                    disabled={isUploading}
                    style={{ padding: '8px', border: '1px dashed var(--border-line)', borderRadius: '6px' }}
                  />
                </label>

                <label className="form-field">
                  <span>Document Category</span>
                  <select
                    value={activeUploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value)}
                    disabled={isUploading}
                  >
                    {DOCUMENT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </label>

                <label className="form-field">
                  <span>Document Description / Remarks</span>
                  <textarea
                    rows={2}
                    value={uploadDescription}
                    onChange={(e) => setUploadDescription(e.target.value)}
                    placeholder="Enter document notes or context…"
                    disabled={isUploading}
                  />
                </label>

                {isUploading && (
                  <div style={{ marginTop: '10px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', marginBottom: '4px' }}>
                      <span>Uploading to Firebase Storage…</span>
                      <b>{uploadProgress}%</b>
                    </div>
                    <div style={{ height: '6px', background: 'var(--border-line)', borderRadius: '3px', overflow: 'hidden' }}>
                      <div style={{ width: `${uploadProgress}%`, height: '100%', background: 'var(--forest)', transition: 'width 0.2s' }} />
                    </div>
                  </div>
                )}

                {uploadError && (
                  <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', marginTop: '10px' }}>
                    <b>Upload Error:</b> {uploadError}
                  </div>
                )}
              </div>

              <div className="modal-actions" style={{ marginTop: '20px' }}>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={isUploading}
                  onClick={() => setUploadModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary-button"
                  disabled={isUploading || !uploadFile}
                >
                  <UploadCloud size={16} /> {isUploading ? 'Uploading…' : 'Upload Document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      {previewDoc && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setPreviewDoc(null)}>
          <div className="portal-modal" role="dialog" aria-modal="true" style={{ maxWidth: '820px', width: '90%' }}>
            <div className="modal-header">
              <div>
                <div className="eyebrow">DOCUMENT PREVIEW</div>
                <h2>{previewDoc.filename}</h2>
                <small style={{ color: 'var(--text-muted)' }}>{previewDoc.category} · {previewDoc.mimeType}</small>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setPreviewDoc(null)}>
                <X size={18} />
              </button>
            </div>

            <div style={{ margin: '16px 0', minHeight: '300px', display: 'grid', placeItems: 'center', background: '#f8fafc', borderRadius: '8px', overflow: 'hidden' }}>
              {previewDoc.mimeType?.startsWith('image/') ? (
                <img
                  src={previewDoc.downloadURL}
                  alt={previewDoc.filename}
                  style={{ maxWidth: '100%', maxHeight: '480px', objectFit: 'contain' }}
                />
              ) : previewDoc.mimeType?.includes('pdf') ? (
                <iframe
                  src={previewDoc.downloadURL}
                  title={previewDoc.filename}
                  style={{ width: '100%', height: '480px', border: 0 }}
                />
              ) : (
                <div style={{ textAlign: 'center', padding: '36px' }}>
                  <FileText size={48} style={{ color: 'var(--forest)', margin: '0 auto 12px' }} />
                  <b>Preview not supported for this file format</b>
                  <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: '6px 0 16px' }}>
                    Download the file to inspect in your desktop application.
                  </p>
                  <a
                    href={previewDoc.downloadURL}
                    download={previewDoc.filename}
                    className="primary-button"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Download size={16} /> Download File
                  </a>
                </div>
              )}
            </div>

            <div className="modal-actions">
              <a
                href={previewDoc.downloadURL}
                download={previewDoc.filename}
                target="_blank"
                rel="noopener noreferrer"
                className="secondary-button"
              >
                <Download size={16} /> Download
              </a>
              <button className="primary-button" onClick={() => setPreviewDoc(null)}>
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmDoc && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setDeleteConfirmDoc(null)}>
          <div className="portal-modal" role="dialog" aria-modal="true" style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <div>
                <div className="eyebrow" style={{ color: '#dc2626' }}>CONFIRM DELETION</div>
                <h2>Delete Document?</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setDeleteConfirmDoc(null)}>
                <X size={18} />
              </button>
            </div>
            <p style={{ fontSize: '14.5px', color: 'var(--text-muted)', margin: '14px 0' }}>
              Are you sure you want to permanently delete <b>{deleteConfirmDoc.filename}</b>? This action will remove the file from storage and delete the audit metadata.
            </p>
            <div className="modal-actions">
              <button className="secondary-button" onClick={() => setDeleteConfirmDoc(null)}>
                Cancel
              </button>
              <button
                className="primary-button"
                style={{ background: '#dc2626', borderColor: '#dc2626' }}
                onClick={() => handleDelete(deleteConfirmDoc)}
              >
                <Trash2 size={16} /> Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
