import { useState } from 'react'
import {
  Check,
  CheckCircle2,
  Plus,
  X,
} from 'lucide-react'

export default function ProjectManagementModule({
  notify,
  projects: propProjects = null,
  onCreateProject,
  onToggleMilestone,
  role,
  departments = [],
}) {
  const [localProjects, setLocalProjects] = useState([])
  const projects = propProjects !== null ? propProjects : localProjects
  const [activeProjectId, setActiveProjectId] = useState(projects[0]?.id || null)
  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null

  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [newProject, setNewProject] = useState({
    name: '',
    department: '',
    departmentId: '',
    lead: '',
    area: '',
    budget: '',
    deadline: '',
  })

  const toggleMilestone = async (projectIndex, milestoneIndex) => {
    const targetProject = projects[projectIndex]
    if (!targetProject) return

    if (onToggleMilestone) {
      try {
        await onToggleMilestone(targetProject.id, milestoneIndex)
      } catch (err) {
        notify?.(err.message || 'Unable to update milestone.')
      }
      return
    }

    // Local fallback
    const updated = [...projects]
    const milestone = updated[projectIndex].milestones[milestoneIndex]
    milestone.done = !milestone.done

    // Recalculate progress
    const total = updated[projectIndex].milestones.length
    const doneCount = updated[projectIndex].milestones.filter((m) => m.done).length
    updated[projectIndex].progress = Math.round((doneCount / total) * 100)

    setLocalProjects(updated)
    notify?.(`Milestone updated for ${updated[projectIndex].name} (${updated[projectIndex].progress}%)`)
  }

  const handleCreateProject = async (e) => {
    e.preventDefault()
    if (isSubmitting) return
    if (!newProject.name || !newProject.budget || (role === 'super-admin' && !newProject.departmentId)) {
      notify?.('Please fill in the project name and estimated budget.')
      return
    }

    setIsSubmitting(true)
    setSubmitError('')

    if (onCreateProject) {
      try {
        const created = await onCreateProject(newProject)
        if (created?.id) setActiveProjectId(created.id)
        setCreateModalOpen(false)
        setNewProject({
          name: '',
          department: '',
          departmentId: '',
          lead: '',
          area: '',
          budget: '',
          deadline: '',
        })
      } catch (err) {
        setSubmitError(err.message || 'Unable to create project.')
        notify?.(err.message || 'Unable to create project.')
      } finally {
        setIsSubmitting(false)
      }
      return
    }

    try {
      // Local fallback
      const created = {
        id: `PRJ-${Math.floor(2400 + Math.random() * 90)}`,
        status: 'Planned',
        progress: 0,
        spent: '₹0.0 L',
        milestones: [
          { name: 'Field Survey & GPS Tagging', done: false },
          { name: 'Engineering Feasibility & Clearance', done: false },
          { name: 'Materials Dispatch & Trenching', done: false },
          { name: 'Erection & Stringing', done: false },
          { name: 'Testing & Commissioning', done: false },
        ],
        ...newProject,
      }
      setLocalProjects([created, ...projects])
      setActiveProjectId(created.id)
      setCreateModalOpen(false)
      notify?.(`Project ${created.id} created successfully.`)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="dashboard-stack">
      {/* Top Controls */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div className="eyebrow">CAPITAL WORKS PROGRAM</div>
          <h2 style={{ fontFamily: 'var(--serif-font)', fontSize: '26px', margin: '4px 0 0', color: 'var(--text-heading)' }}>
            Infrastructure Project Delivery & Modernization
          </h2>
        </div>
        <button className="primary-button" onClick={() => setCreateModalOpen(true)}>
          <Plus size={16} /> New Modernization Project
        </button>
      </div>

      {/* Projects Grid & Milestone Workspace */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px' }}>
        {/* Projects List */}
        <section className="panel" style={{ padding: '24px' }}>
          <div className="panel-heading">
            <div>
              <h3>Active Project Portfolio ({projects.length})</h3>
              <p>Select a project to inspect milestones and delivery timeline.</p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '12px' }}>
            {projects.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                <p style={{ margin: 0 }}>No projects have been registered yet.</p>
              </div>
            ) : (
              projects.map((proj) => {
              const isSelected = activeProject?.id === proj.id
              const statusColor =
                proj.status === 'Completed' ? 'green' :
                proj.status === 'Ongoing' ? 'blue' :
                proj.status === 'Delayed' ? 'red' : 'amber'

              return (
                <div
                  key={proj.id}
                  onClick={() => setActiveProjectId(proj.id)}
                  style={{
                    border: '1px solid ' + (isSelected ? 'var(--forest)' : 'var(--border-line)'),
                    borderRadius: '12px',
                    padding: '20px',
                    background: isSelected ? 'rgba(41, 72, 59, 0.04)' : 'var(--surface)',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                    <div>
                      <span className="eyebrow">{proj.id} · {proj.area}</span>
                      <h4 style={{ margin: '4px 0', fontSize: '18px', fontFamily: 'var(--serif-font)', color: 'var(--text-heading)' }}>
                        {proj.name}
                      </h4>
                    </div>
                    <span className={`status-pill ${statusColor}`}>
                      <i /> {proj.status}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div style={{ margin: '14px 0 8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: 'var(--text-muted)', marginBottom: '6px' }}>
                      <span>Delivery Progress</span>
                      <b>{proj.progress}%</b>
                    </div>
                    <div style={{ width: '100%', height: '8px', borderRadius: '4px', background: 'var(--surface-subtle)', overflow: 'hidden' }}>
                      <div style={{ width: `${proj.progress}%`, height: '100%', borderRadius: '4px', background: proj.status === 'Delayed' ? '#dc2626' : 'var(--forest)' }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', color: 'var(--text-muted)', marginTop: '12px', paddingTop: '10px', borderTop: '1px solid var(--border-line)' }}>
                    <span>Budget: <b>{proj.budget}</b> (Spent: {proj.spent || '₹0 L'})</span>
                    <span>Lead: <b>{proj.lead}</b></span>
                  </div>
                </div>
              )
            }))}
          </div>
        </section>

        {/* Selected Project Milestone Tracker */}
        <aside className="panel" style={{ padding: '28px' }}>
          {activeProject ? (
            <>
              <div style={{ borderBottom: '1px solid var(--border-line)', paddingBottom: '16px', marginBottom: '20px' }}>
                <span className="eyebrow">{activeProject.id} MILESTONES</span>
                <h3 style={{ fontFamily: 'var(--serif-font)', fontSize: '20px', margin: '4px 0 6px', color: 'var(--text-heading)' }}>
                  {activeProject.name}
                </h3>
                <p style={{ margin: 0, fontSize: '14px', color: 'var(--text-muted)' }}>
                  Target Delivery: {activeProject.deadline} · Assigned Engineer: {activeProject.lead}
                </p>
              </div>

              <div style={{ marginBottom: '20px' }}>
                <b style={{ display: 'block', fontSize: '14px', marginBottom: '12px', color: 'var(--text-main)' }}>
                  Delivery Milestones ({activeProject.milestones?.filter(m => m.done).length || 0} / {activeProject.milestones?.length || 0})
                </b>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {activeProject.milestones?.map((milestone, mIdx) => {
                    const pIdx = projects.findIndex(p => p.id === activeProject.id)
                    return (
                      <label
                        key={milestone.name}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '14px',
                          padding: '12px 16px',
                          borderRadius: '8px',
                          border: '1px solid ' + (milestone.done ? 'rgba(22, 163, 74, 0.3)' : 'var(--border-line)'),
                          background: milestone.done ? 'rgba(22, 163, 74, 0.05)' : 'var(--surface)',
                          cursor: 'pointer',
                          fontSize: '14px',
                          fontWeight: milestone.done ? '600' : '400',
                          color: milestone.done ? '#16a34a' : 'var(--text-main)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={milestone.done}
                          onChange={() => toggleMilestone(pIdx, mIdx)}
                          style={{ width: '18px', height: '18px', accentColor: 'var(--forest)' }}
                        />
                        <span style={{ textDecoration: milestone.done ? 'line-through' : 'none', color: milestone.done ? 'var(--text-muted)' : 'inherit' }}>
                          {milestone.name}
                        </span>
                        {milestone.done && <CheckCircle2 size={16} style={{ marginLeft: 'auto', color: '#16a34a' }} />}
                      </label>
                    )
                  })}
                </div>
              </div>

              <div style={{ background: 'var(--surface-subtle)', borderRadius: '10px', padding: '16px', fontSize: '14px', color: 'var(--text-muted)', lineHeight: '1.5' }}>
                <b style={{ color: 'var(--text-main)', display: 'block', marginBottom: '4px' }}>Project Governance</b>
                Milestone signoffs trigger automatic contractor progress billing and update regional electricity reliability index metrics.
              </div>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
              Select a project from the left to view milestones.
            </div>
          )}
        </aside>
      </div>

      {/* Create Project Modal */}
      {createModalOpen && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setCreateModalOpen(false)}>
          <div className="portal-modal" role="dialog" aria-modal="true">
            <div className="modal-header">
              <div>
                <div className="eyebrow">NEW PROJECT</div>
                <h2>Register Modernization Project</h2>
              </div>
              <button className="icon-button" aria-label="Close" onClick={() => setCreateModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateProject}>
              <div className="modal-fields">
                <label className="form-field">
                  <span>Project Title</span>
                  <input
                    required
                    value={newProject.name}
                    onChange={(e) => setNewProject({ ...newProject, name: e.target.value })}
                    placeholder="e.g. Deccan Substation Underground Ring Conversion"
                  />
                </label>
                <label className="form-field">
                  <span>Area / Feeder</span>
                  <input
                    required
                    value={newProject.area}
                    onChange={(e) => setNewProject({ ...newProject, area: e.target.value })}
                    placeholder="e.g. Deccan Commercial Corridor"
                  />
                </label>
                {role === 'super-admin' && (
                  <label className="form-field">
                    <span>Owning Department</span>
                    <select
                      required
                      value={newProject.departmentId}
                      onChange={(e) => {
                        const department = departments.find((item) => item.id === e.target.value)
                        setNewProject({
                          ...newProject,
                          departmentId: e.target.value,
                          department: department?.name || '',
                        })
                      }}
                    >
                      <option value="">Select an approved department</option>
                      {departments.map((department) => (
                        <option key={department.id} value={department.id}>{department.name} ({department.id})</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="form-field">
                  <span>Estimated Budget (₹)</span>
                  <input
                    required
                    value={newProject.budget}
                    onChange={(e) => setNewProject({ ...newProject, budget: e.target.value })}
                    placeholder="e.g. ₹1.85 Cr"
                  />
                </label>
                <label className="form-field">
                  <span>Target Completion Date</span>
                  <input
                    type="date"
                    required
                    value={newProject.deadline}
                    onChange={(e) => setNewProject({ ...newProject, deadline: e.target.value })}
                  />
                </label>
                <label className="form-field">
                  <span>Assigned Lead Engineer</span>
                  <input
                    value={newProject.lead}
                    onChange={(e) => setNewProject({ ...newProject, lead: e.target.value })}
                    placeholder="e.g. Lead Project Engineer"
                  />
                </label>
              </div>
              {submitError && (
                <div className="detail-note" style={{ color: '#b91c1c', borderLeftColor: '#ef4444', margin: '0 0 16px' }}>
                  <b>Error:</b> {submitError}
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="secondary-button" disabled={isSubmitting} onClick={() => setCreateModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="primary-button" disabled={isSubmitting}>
                  <Check size={16} /> {isSubmitting ? 'Creating Project…' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
