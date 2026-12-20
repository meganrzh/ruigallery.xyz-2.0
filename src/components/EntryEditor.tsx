import React, { useState, useMemo } from 'react';
import {
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  Eye,
  ArrowLeft,
  Image as ImageIcon,
  Quote,
  AlignLeft,
  Columns,
  Check,
  AlertCircle,
  FileText,
  Compass,
  Tag,
  Layers,
  Sparkles,
  MapPin,
  List as ListIcon,
  Bookmark,
  Code,
  Upload,
  Link as LinkIcon,
  Loader2,
  X,
  Images as ImagesIcon,
} from 'lucide-react';
import {
  Entry,
  EntryBlock,
  Study,
  Collection,
  Thread,
  ImageCrop,
  RuiRevision,
  INITIAL_ENTRY_MEDIUMS,
} from '../types';
import { EntryReaderPreview } from './EntryReaderPreview';
import { FormattedTextarea } from '../utils/textFormatting';
import { formatFullDate, getTodayLocalArchivalDate } from '../utils/dateFormatting';
import { normalizeRelatedEntryIds } from '../utils/crossReferences';
import { api } from '../services/api';
import { ImageUploaderField } from './ImageUploaderField';
import { GalleryBlockEditor } from './GalleryBlockEditor';

interface EntryEditorProps {
  initialEntry?: Entry | null;
  entries: Entry[];
  collections: Collection[];
  studies: Study[];
  threads: Thread[];
  onSave: (entryData: Omit<Entry, 'id'>, existingId?: string) => Promise<void>;
  onCancel: () => void;
}

export const EntryEditor: React.FC<EntryEditorProps> = ({
  initialEntry,
  entries,
  collections,
  studies,
  threads,
  onSave,
  onCancel,
}) => {
  const isEditing = Boolean(initialEntry);

  // Medium choices
  const existingMediums = Array.from(
    new Set([
      ...INITIAL_ENTRY_MEDIUMS,
      ...entries.map((e) => e.medium).filter((m): m is string => Boolean(m && m.trim())),
    ])
  );

  // Core metadata
  const [title, setTitle] = useState(initialEntry?.title || '');
  const [subtitle, setSubtitle] = useState(initialEntry?.subtitle || '');
  const [slug, setSlug] = useState(initialEntry?.slug || '');
  const [entryNumber] = useState(initialEntry?.entryNumber || '');
  const [ruiRevision, setRuiRevision] = useState<RuiRevision | ''>(initialEntry?.ruiRevision || '');

  // Medium
  const [mediumChoice, setMediumChoice] = useState(() => {
    if (!initialEntry?.medium) return '__none__';
    if (existingMediums.includes(initialEntry.medium)) return initialEntry.medium;
    return '__custom__';
  });
  const [customMedium, setCustomMedium] = useState(() => {
    if (initialEntry?.medium && !existingMediums.includes(initialEntry.medium)) {
      return initialEntry.medium;
    }
    return '';
  });

  // Collection & Study (Optional)
  const [collectionId, setCollectionId] = useState<string>(initialEntry?.collectionId || '');
  const [studyId, setStudyId] = useState<string>(initialEntry?.studyId || '');

  // Current effective entry medium
  const effectiveMedium = useMemo(() => {
    if (mediumChoice === '__custom__') return customMedium.trim();
    if (mediumChoice && mediumChoice !== '__none__') return mediumChoice.trim();
    return '';
  }, [mediumChoice, customMedium]);

  // Current assigned collection object (Collections are always cross-medium)
  const assignedCollection = useMemo(() => {
    if (!collectionId) return null;
    return collections.find((c) => c.id === collectionId) || null;
  }, [collections, collectionId]);

  // Current assigned study object
  const assignedStudy = useMemo(() => {
    if (!studyId) return null;
    return studies.find((s) => s.id === studyId) || null;
  }, [studies, studyId]);

  // Check if assigned study's medium scope conflicts with entry's medium
  const isStudyIncompatible = useMemo(() => {
    if (!assignedStudy || !assignedStudy.mediumScope) return false;
    // An assigned study with a medium scope requires the entry to have that exact medium
    return !effectiveMedium || assignedStudy.mediumScope !== effectiveMedium;
  }, [assignedStudy, effectiveMedium]);

  // Dates & Location
  const [createdDate, setCreatedDate] = useState(() => {
    if (initialEntry) {
      return initialEntry.createdDate ? formatFullDate(initialEntry.createdDate) : '';
    }
    return getTodayLocalArchivalDate();
  });
  const [displayDate, setDisplayDate] = useState(initialEntry?.displayDate || '');
  const [location, setLocation] = useState(initialEntry?.location || '');

  // Editorial & Showcase
  const [summary, setSummary] = useState(initialEntry?.summary || initialEntry?.excerpt || '');
  const [visibility, setVisibility] = useState<Entry['visibility']>(initialEntry?.visibility || 'published');
  const [featuredOnHome, setFeaturedOnHome] = useState(Boolean(initialEntry?.featuredOnHome));
  const [homeLayoutWeight, setHomeLayoutWeight] = useState<Entry['homeLayoutWeight']>(
    initialEntry?.homeLayoutWeight || 'standard'
  );
  const [coverImage, setCoverImage] = useState(initialEntry?.coverImage || '');
  const [coverImageCaption, setCoverImageCaption] = useState(initialEntry?.coverImageCaption || '');
  const [coverImageAlt, setCoverImageAlt] = useState(initialEntry?.coverImageAlt || '');
  const [coverImageCrop, setCoverImageCrop] = useState<ImageCrop | undefined>(() =>
    initialEntry?.coverImage && initialEntry?.coverImageCrop
      ? { ...initialEntry.coverImageCrop }
      : undefined
  );

  // Reset previous crop whenever the cover image is replaced or cleared
  const handleCoverImageChange = (nextUrl: string) => {
    if (nextUrl.trim() !== coverImage.trim()) {
      setCoverImageCrop(undefined);
    }
    setCoverImage(nextUrl);
  };

  // Metadata
  const [readingTime, setReadingTime] = useState(initialEntry?.metadata?.readingTime || '');
  const [dimensions, setDimensions] = useState(initialEntry?.metadata?.dimensions || '');
  const [edition, setEdition] = useState(initialEntry?.metadata?.edition || '');

  // Relationships
  const [threadIds, setThreadIds] = useState<string[]>(initialEntry?.threadIds || []);
  const [relatedStudyIds, setRelatedStudyIds] = useState<string[]>(initialEntry?.relatedStudyIds || []);
  const [relatedEntryIds, setRelatedEntryIds] = useState<string[]>(() =>
    normalizeRelatedEntryIds(initialEntry?.relatedEntryIds, initialEntry?.id)
  );

  // Blocks
  const [blocks, setBlocks] = useState<EntryBlock[]>(() => {
    if (initialEntry?.blocks && initialEntry.blocks.length > 0) {
      return JSON.parse(JSON.stringify(initialEntry.blocks));
    }
    return [
      {
        type: 'paragraph',
        content: 'Write archival notebook or essay prose here...',
      },
    ];
  });

  // UI state
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showReaderPreview, setShowReaderPreview] = useState(false);

  const [isSlugUserModified, setIsSlugUserModified] = useState(false);

  // Auto-slug generator on title edit for new entries
  const handleTitleChange = (val: string) => {
    setTitle(val);
    if (!isEditing && !isSlugUserModified) {
      const generated = val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      setSlug(generated);
    }
  };

  // Block management
  const addBlock = (block: EntryBlock) => {
    setBlocks((prev) => [...prev, block]);
  };

  const removeBlock = (index: number) => {
    setBlocks((prev) => prev.filter((_, i) => i !== index));
  };

  const moveBlock = (index: number, direction: 'up' | 'down') => {
    setBlocks((prev) => {
      if (direction === 'up' && index === 0) return prev;
      if (direction === 'down' && index === prev.length - 1) return prev;
      const targetIndex = direction === 'up' ? index - 1 : index + 1;
      const copy = [...prev];
      const item = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = item;
      return copy;
    });
  };

  const updateBlockAt = (index: number, updated: EntryBlock) => {
    setBlocks((prev) => {
      const copy = [...prev];
      copy[index] = updated;
      return copy;
    });
  };

  // Save handler with explicit draft / published target
  const handleSubmit = async (e?: React.FormEvent, targetVisibility?: 'published' | 'draft') => {
    if (e) {
      e.preventDefault();
    }
    if (!title.trim()) {
      setFormError('Please enter an Entry Title.');
      return;
    }
    if (!createdDate.trim()) {
      setFormError('Archival Date is required (e.g. YYYY.MM.DD) to position the work chronologically in the archive.');
      return;
    }

    if (isStudyIncompatible && assignedStudy) {
      setFormError(
        `Cannot save: This Entry's medium ("${effectiveMedium || 'None'}") is incompatible with its assigned study ("${assignedStudy.title}", scoped strictly to "${assignedStudy.mediumScope}"). Please select a compatible study or clear the study assignment.`
      );
      return;
    }

    setFormError(null);
    setIsSaving(true);

    const effectiveVisibility = targetVisibility || visibility;
    const effectiveFeatured = effectiveVisibility === 'draft' ? false : featuredOnHome;

    let finalMedium: string | undefined = undefined;
    if (mediumChoice === '__custom__') {
      finalMedium = customMedium.trim() || undefined;
    } else if (mediumChoice && mediumChoice !== '__none__') {
      finalMedium = mediumChoice.trim() || undefined;
    }

    const fallbackSlug =
      title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') ||
      `entry-${Date.now()}`;

    const payload: Omit<Entry, 'id'> = {
      slug: slug.trim() || fallbackSlug,
      entryNumber: isEditing ? entryNumber : '',
      collectionId: collectionId.trim() ? collectionId.trim() : null,
      studyId: studyId.trim() ? studyId.trim() : null,
      title: title.trim(),
      subtitle: subtitle.trim() || undefined,
      ruiRevision: ruiRevision ? (ruiRevision as RuiRevision) : null,
      medium: finalMedium,
      createdDate: formatFullDate(createdDate.trim()) || createdDate.trim(),
      publishedDate: formatFullDate(createdDate.trim()) || createdDate.trim(),
      displayDate: displayDate.trim() || undefined,
      location: location.trim() || undefined,
      threadIds,
      relatedStudyIds,
      relatedEntryIds: normalizeRelatedEntryIds(relatedEntryIds, initialEntry?.id),
      summary: summary.trim() || undefined,
      excerpt: summary.trim() || undefined,
      blocks,
      visibility: effectiveVisibility,
      featuredOnHome: effectiveFeatured,
      homeLayoutWeight,
      coverImage: coverImage.trim() || undefined,
      coverImageCaption: coverImageCaption.trim() || undefined,
      coverImageAlt: coverImageAlt.trim() || undefined,
      coverImageCrop: coverImage.trim() ? (coverImageCrop ?? null) : null,
      metadata: {
        ...(readingTime ? { readingTime } : {}),
        ...(dimensions ? { dimensions } : {}),
        ...(edition ? { edition } : {}),
        ...(location ? { location } : {}),
        ...(finalMedium ? { medium: finalMedium } : {}),
      },
    };

    try {
      await onSave(payload, initialEntry?.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error saving entry';
      setFormError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  // Filter studies by selected collection and eligible medium scope:
  // 1. Must belong to selected collection (if one is chosen)
  // 2. Either cross-medium (no mediumScope) OR scoped to entry's effective medium OR currently assigned to this entry
  const availableStudies = useMemo(() => {
    const list = collectionId
      ? studies.filter((s) => s.collectionId === collectionId)
      : studies;
    return list.filter((s) => {
      if (!s.mediumScope) return true;
      if (effectiveMedium && s.mediumScope === effectiveMedium) return true;
      if (s.id === studyId) return true;
      return false;
    });
  }, [studies, collectionId, effectiveMedium, studyId]);

  return (
    <div className="space-y-8 animate-fade-in font-mono-archival text-xs">
      {/* Top Action Bar */}
      <div className="bg-[#F4F3EE] border border-[#E5E3DB] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 sticky top-0 z-20 shadow-xs">
        <div className="flex items-center space-x-3">
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 hover:bg-[#EAE8E0] text-[#6E6E66] hover:text-[#141413] transition-colors border border-transparent hover:border-[#E5E3DB]"
            title="Cancel"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center space-x-2 text-[10px] text-[#8C8C82] uppercase tracking-wider">
              <span>UNIFIED CMS</span>
              <span>•</span>
              <span className="text-[#9E2A2B] font-semibold">
                {isEditing ? `EDIT ENTRY ${entryNumber}` : 'AUTHOR NEW ENTRY'}
              </span>
              <span
                className={`px-1.5 py-0.2 text-[9px] font-medium tracking-wide uppercase ${
                  visibility === 'published'
                    ? 'bg-[#EAE8E0] text-[#141413] border border-[#D5D3CB]'
                    : 'bg-[#FAF0E6] text-[#B45309] border border-[#FDE68A]'
                }`}
              >
                {visibility.toUpperCase()}
              </span>
            </div>
            <h2 className="font-serif text-lg text-[#141413] font-medium truncate max-w-md">
              {title || 'Untitled Archival Entry'}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowReaderPreview(true)}
            className="px-3 py-1.5 bg-[#FBFBFA] border border-[#E5E3DB] hover:border-[#141413] text-[#141413] flex items-center space-x-1.5 transition-colors"
          >
            <Eye className="w-3.5 h-3.5 text-[#9E2A2B]" />
            <span>Reader Preview</span>
          </button>

          {!isEditing ? (
            <>
              <button
                type="button"
                onClick={() => handleSubmit(undefined, 'draft')}
                disabled={isSaving}
                className="px-3.5 py-1.5 bg-[#FBFBFA] border border-[#D5D3CB] hover:border-[#141413] text-[#141413] flex items-center space-x-1.5 font-medium transition-colors disabled:opacity-50"
                title="Save as Draft (Assigns accession number, excluded from public archive)"
              >
                <span>{isSaving ? 'Saving...' : 'Save as Draft'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(undefined, 'published')}
                disabled={isSaving}
                className="px-4 py-1.5 bg-[#9E2A2B] hover:bg-[#801C1D] text-[#FBFBFA] flex items-center space-x-1.5 font-medium transition-colors disabled:opacity-50"
                title="Publish Entry (Assigns accession number and publishes publicly)"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Publishing...' : 'Publish Entry'}</span>
              </button>
            </>
          ) : visibility === 'draft' ? (
            <>
              <button
                type="button"
                onClick={() => handleSubmit(undefined, 'draft')}
                disabled={isSaving}
                className="px-3.5 py-1.5 bg-[#FBFBFA] border border-[#D5D3CB] hover:border-[#141413] text-[#141413] flex items-center space-x-1.5 font-medium transition-colors disabled:opacity-50"
                title="Save changes and keep in Draft state"
              >
                <span>{isSaving ? 'Saving...' : 'Save Draft'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(undefined, 'published')}
                disabled={isSaving}
                className="px-4 py-1.5 bg-[#9E2A2B] hover:bg-[#801C1D] text-[#FBFBFA] flex items-center space-x-1.5 font-medium transition-colors disabled:opacity-50"
                title="Publish Draft to Public Archive"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Publishing...' : 'Publish Entry'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleSubmit(undefined, 'draft')}
                disabled={isSaving}
                className="px-3 py-1.5 bg-[#FAF0E6] border border-[#FDE68A] hover:border-[#B45309] text-[#B45309] flex items-center space-x-1.5 transition-colors disabled:opacity-50"
                title="Revert published entry back to Draft (unlisted from public archive)"
              >
                <span>{isSaving ? 'Updating...' : 'Move to Draft'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(undefined, 'published')}
                disabled={isSaving}
                className="px-4 py-1.5 bg-[#9E2A2B] hover:bg-[#801C1D] text-[#FBFBFA] flex items-center space-x-1.5 font-medium transition-colors disabled:opacity-50"
                title="Save changes to published entry"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Saving...' : 'Save Changes'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {formError && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-700 flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Section 1: Core Archival Identity */}
        <section className="bg-[#FBFBFA] border border-[#E5E3DB] p-6 space-y-6">
          <div className="pb-3 border-b border-[#E5E3DB] flex items-center justify-between">
            <h3 className="font-serif text-base text-[#141413] font-medium flex items-center space-x-2">
              <FileText className="w-4 h-4 text-[#9E2A2B]" />
              <span>1. Archival Identity & Classification</span>
            </h3>
            <span className="text-[10px] text-[#8C8C82] uppercase">Core Metadata</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Title */}
            <div className="md:col-span-8">
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Entry Title *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder="e.g. The Shape of Drift: On Tidal Erosion & Coastal Memory"
                className="w-full p-2.5 bg-[#F4F3EE] border border-[#E5E3DB] font-serif text-lg text-[#141413] focus:border-[#141413] focus:outline-hidden"
                required
              />
            </div>

            {/* Accession Number */}
            <div className="md:col-span-2">
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Accession # {isEditing ? '(Immutable)' : ''}
              </label>
              {isEditing ? (
                <div className="w-full p-2.5 bg-[#EFECE6] border border-[#E5E3DB] text-[#141413] font-mono-archival text-sm flex items-center justify-between">
                  <span>ENTRY {entryNumber}</span>
                  <span className="text-[10px] text-[#8C8C82] uppercase tracking-wider">Permanent Archive ID</span>
                </div>
              ) : (
                <div className="w-full p-2.5 bg-[#EFECE6] border border-dashed border-[#D5D3CB] text-[#8C8C82] font-mono-archival text-xs flex items-center space-x-2 select-none">
                  <span className="inline-block w-2 h-2 rounded-full bg-[#8C8C82]/40" />
                  <span>Accession # — assigned on save</span>
                </div>
              )}
            </div>

            {/* Visibility */}
            <div className="md:col-span-2">
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Publication Status
              </label>
              <select
                value={visibility}
                onChange={(e) => {
                  const val = e.target.value as Entry['visibility'];
                  setVisibility(val);
                  if (val === 'draft') {
                    setFeaturedOnHome(false);
                  }
                }}
                className="w-full p-2.5 bg-[#F4F3EE] border border-[#E5E3DB] text-[#141413] font-medium"
              >
                <option value="draft">Draft (Unlisted)</option>
                <option value="published">Published (Public)</option>
              </select>
            </div>

            {/* Subtitle */}
            <div className="md:col-span-8">
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Subtitle / Secondary Descriptor
              </label>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="e.g. Field observations on littoral geology and structural decay"
                className="w-full p-2 bg-[#F4F3EE] border border-[#E5E3DB] font-serif text-sm text-[#141413]"
              />
            </div>

            {/* Slug */}
            <div className="md:col-span-4">
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                URL Slug *
              </label>
              <input
                type="text"
                value={slug}
                onChange={(e) => {
                  setIsSlugUserModified(true);
                  setSlug(e.target.value);
                }}
                className="w-full p-2 bg-[#F4F3EE] border border-[#E5E3DB] text-[#141413]"
                required
              />
            </div>

            {/* Creative Medium Classification */}
            <div className="md:col-span-8 p-3 bg-[#F4F3EE] border border-[#E5E3DB] space-y-2">
              <label className="block text-[#141413] text-[11px] font-semibold uppercase flex items-center justify-between">
                <span>Creative Medium Classification</span>
                <span className="text-[#8C8C82] text-[10px] font-normal">Controls Laboratory Filter</span>
              </label>
              <select
                value={mediumChoice}
                onChange={(e) => setMediumChoice(e.target.value)}
                className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] text-[#141413]"
              >
                <option value="__none__">(No Medium Assigned / Unclassified)</option>
                {existingMediums.map((med) => (
                  <option key={med} value={med}>
                    {med}
                  </option>
                ))}
                <option value="__custom__">+ Custom / New Medium...</option>
              </select>

              {mediumChoice === '__custom__' && (
                <input
                  type="text"
                  placeholder="e.g. Architectural Casting, Sound Recording..."
                  value={customMedium}
                  onChange={(e) => setCustomMedium(e.target.value)}
                  className="w-full p-2 bg-[#FBFBFA] border border-[#141413] text-[#141413]"
                  autoFocus
                />
              )}

              {isStudyIncompatible && assignedStudy && (
                <div className="p-2.5 bg-[#FFF5F5] border border-[#9E2A2B]/40 text-[#9E2A2B] text-xs font-mono-archival flex items-start space-x-2 mt-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-semibold uppercase block">Study Mismatch:</span>
                    <p className="text-[11px] leading-tight">
                      The assigned Study ("{assignedStudy.title}") requires Medium "{assignedStudy.mediumScope}". Please reassign the Study in Section 2 or clear it before saving.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* RUI Revision */}
            <div className="md:col-span-4 p-3 bg-[#F4F3EE] border border-[#E5E3DB] space-y-2">
              <label className="block text-[#141413] text-[11px] font-semibold uppercase">
                RUI Revision
              </label>
              <select
                value={ruiRevision}
                onChange={(e) => setRuiRevision(e.target.value as RuiRevision | '')}
                className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] text-[#141413]"
              >
                <option value="">(None / Unassigned - Migrated Works)</option>
                <option value="REV 00">REV 00 (Initial State)</option>
                <option value="REV 01">REV 01 (Major Maturation)</option>
                <option value="REV 02">REV 02 (Expanded Fieldwork)</option>
                <option value="REV 03">REV 03 (Resolved Thesis)</option>
              </select>
            </div>

            {/* Archival Date & Display Date (Adjacent in Section 1) */}
            <div className="md:col-span-6 p-3 bg-[#F4F3EE] border border-[#E5E3DB] space-y-1.5">
              <label className="block text-[#141413] text-[11px] font-semibold uppercase flex items-center justify-between">
                <span>Archival Date *</span>
                <span className="text-[#8C8C82] text-[10px] font-normal">YYYY.MM.DD</span>
              </label>
              <input
                type="text"
                value={createdDate}
                onChange={(e) => setCreatedDate(e.target.value)}
                placeholder="2026.10.14"
                className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] text-[#141413] font-mono-archival"
                required
              />
              <p className="text-[10px] text-[#8C8C82] leading-tight">
                The historical/chronological date of the work. Used for archive ordering and Latest Works.
              </p>
            </div>

            <div className="md:col-span-6 p-3 bg-[#F4F3EE] border border-[#E5E3DB] space-y-1.5">
              <label className="block text-[#141413] text-[11px] font-semibold uppercase flex items-center justify-between">
                <span>Display Date</span>
                <span className="text-[#8C8C82] text-[10px] font-normal">Optional Editorial</span>
              </label>
              <input
                type="text"
                value={displayDate}
                onChange={(e) => setDisplayDate(e.target.value)}
                placeholder="e.g. May 2025, Autumn 2024"
                className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] text-[#141413] font-mono-archival"
              />
              <p className="text-[10px] text-[#8C8C82] leading-tight">
                Optional public-facing date wording, e.g. May 2025, Autumn 2024.
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: Study / Collection Context & Conceptual Threads */}
        <section className="bg-[#FBFBFA] border border-[#E5E3DB] p-6 space-y-6">
          <div className="pb-3 border-b border-[#E5E3DB] flex items-center justify-between">
            <h3 className="font-serif text-base text-[#141413] font-medium flex items-center space-x-2">
              <Compass className="w-4 h-4 text-[#9E2A2B]" />
              <span>2. Research Context & Relations</span>
            </h3>
            <span className="text-[10px] text-[#8C8C82] uppercase">Optional Inquiries</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Collection */}
            <div>
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Collection Assignment
              </label>
              <select
                value={collectionId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setCollectionId(nextId);
                  // Reset study if not in this collection
                  if (nextId) {
                    const validInCol = studies.some(
                      (s) => s.id === studyId && s.collectionId === nextId
                    );
                    if (!validInCol) setStudyId('');
                  } else {
                    setStudyId('');
                  }
                }}
                className="w-full p-2 bg-[#F4F3EE] border border-[#E5E3DB] text-[#141413]"
              >
                <option value="">(Independent / No Collection)</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>

            {/* Study */}
            <div>
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Primary Study Assignment
              </label>
              <select
                value={studyId}
                onChange={(e) => {
                  const nextStudyId = e.target.value;
                  setStudyId(nextStudyId);
                  if (nextStudyId && !collectionId) {
                    const found = studies.find((s) => s.id === nextStudyId);
                    if (found?.collectionId) {
                      setCollectionId(found.collectionId);
                    }
                  }
                }}
                className={`w-full p-2 bg-[#F4F3EE] border text-[#141413] ${
                  isStudyIncompatible ? 'border-[#9E2A2B] bg-[#FFF5F5]' : 'border-[#E5E3DB]'
                }`}
              >
                <option value="">(Independent / No Study)</option>
                {availableStudies.map((s) => {
                  const isThisIncompatible = Boolean(
                    s.mediumScope && effectiveMedium && s.mediumScope !== effectiveMedium
                  );
                  const scopeLabel = s.mediumScope ? s.mediumScope : 'Cross-Medium';
                  return (
                    <option key={s.id} value={s.id}>
                      {s.title} — {scopeLabel}
                      {isThisIncompatible ? ' [INCOMPATIBLE WITH MEDIUM]' : ''}
                    </option>
                  );
                })}
              </select>

              {isStudyIncompatible && assignedStudy && (
                <div className="p-3 bg-[#FFF5F5] border border-[#9E2A2B]/40 text-[#9E2A2B] text-xs font-mono-archival space-y-1.5 mt-2">
                  <div className="flex items-center space-x-1.5 font-semibold uppercase">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Incompatible Study Assignment</span>
                  </div>
                  <p className="leading-relaxed text-[11px]">
                    This Entry is assigned to <strong className="text-[#141413]">"{assignedStudy.title}"</strong>, which is scoped strictly to <strong className="text-[#141413]">{assignedStudy.mediumScope}</strong>. Because this Entry's Medium is {effectiveMedium ? <strong className="text-[#141413]">"{effectiveMedium}"</strong> : 'unassigned'}, you must choose a compatible Study or clear the assignment before saving.
                  </p>
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => setStudyId('')}
                      className="underline font-semibold hover:text-[#141413] text-[11px]"
                    >
                      Clear Study Assignment
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Location / Coordinate */}
            <div>
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Location / Coordinate
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Venice (Dorsoduro)"
                className="w-full p-2 bg-[#F4F3EE] border border-[#E5E3DB] text-[#141413]"
              />
            </div>
          </div>

          {/* Conceptual Threads Multi-Select */}
          <div className="pt-3 border-t border-[#EFEFEA] space-y-2">
            <label className="block text-[#8C8C82] text-[10px] uppercase">
              Assign Conceptual Threads
            </label>
            <div className="flex flex-wrap gap-2">
              {threads.map((t) => {
                const isChecked = threadIds.includes(t.id);
                return (
                  <label
                    key={t.id}
                    className={`px-2.5 py-1 border cursor-pointer select-none transition-colors ${
                      isChecked
                        ? 'bg-[#9E2A2B] text-[#FBFBFA] border-[#9E2A2B]'
                        : 'bg-[#F4F3EE] text-[#4A4A44] border-[#E5E3DB] hover:border-[#141413]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={isChecked}
                      onChange={() => {
                        if (isChecked) {
                          setThreadIds(threadIds.filter((id) => id !== t.id));
                        } else {
                          setThreadIds([...threadIds, t.id]);
                        }
                      }}
                    />
                    #{t.name}
                  </label>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 3: Editorial Showcase & Homepage Featuring */}
        <section className="bg-[#FBFBFA] border border-[#E5E3DB] p-6 space-y-6">
          <div className="pb-3 border-b border-[#E5E3DB] flex items-center justify-between">
            <h3 className="font-serif text-base text-[#141413] font-medium flex items-center space-x-2">
              <Sparkles className="w-4 h-4 text-[#9E2A2B]" />
              <span>3. Editorial Showcase & Homepage Presentation</span>
            </h3>
            <span className="text-[10px] text-[#8C8C82] uppercase">Homepage Grid</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Featuring Toggles */}
            <div className="md:col-span-6 p-4 bg-[#F4F3EE] border border-[#E5E3DB] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-semibold text-[#141413] text-xs block">
                    Feature on Homepage Grid
                  </span>
                  <span className="text-[10px] text-[#8C8C82]">
                    {visibility === 'draft'
                      ? 'Draft entries are ineligible for Homepage curation until published.'
                      : 'Display this Entry directly in the curated showcase on the home page.'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={visibility === 'draft'}
                  onClick={() => setFeaturedOnHome(!featuredOnHome)}
                  className={`px-3 py-1 text-xs border transition-colors ${
                    visibility === 'draft'
                      ? 'bg-[#F4F3EE] text-[#A8A8A0] border-[#E5E3DB] cursor-not-allowed'
                      : featuredOnHome
                      ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                      : 'bg-[#FBFBFA] text-[#6E6E66] border-[#E5E3DB]'
                  }`}
                  title={visibility === 'draft' ? 'Drafts cannot be featured on Homepage' : undefined}
                >
                  {visibility === 'draft' ? 'LOCKED (DRAFT)' : featuredOnHome ? 'FEATURED' : 'NOT FEATURED'}
                </button>
              </div>

              {featuredOnHome && (
                <div className="pt-3 border-t border-[#E5E3DB]">
                  <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                    Homepage Layout Weight
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setHomeLayoutWeight('dominant')}
                      className={`p-2 border text-center transition-colors ${
                        homeLayoutWeight === 'dominant'
                          ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                          : 'bg-[#FBFBFA] text-[#6E6E66] border-[#E5E3DB]'
                      }`}
                    >
                      <span className="block font-semibold text-xs">Dominant Hero</span>
                      <span className="text-[10px] text-gray-400">Large feature spot</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setHomeLayoutWeight('standard')}
                      className={`p-2 border text-center transition-colors ${
                        homeLayoutWeight === 'standard'
                          ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
                          : 'bg-[#FBFBFA] text-[#6E6E66] border-[#E5E3DB]'
                      }`}
                    >
                      <span className="block font-semibold text-xs">Standard Grid</span>
                      <span className="text-[10px] text-gray-400">3-column grid item</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Summary / Thesis Excerpt */}
            <div className="md:col-span-6 space-y-1">
              <label className="block text-[#8C8C82] text-[10px] uppercase mb-1">
                Summary / Thesis Excerpt
              </label>
              <textarea
                rows={4}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="A concise summary or thesis opening for teasers and homepage cards..."
                className="w-full p-2 bg-[#F4F3EE] border border-[#E5E3DB] font-serif text-sm text-[#141413]"
              />
            </div>

            {/* Cover Image */}
            <div className="md:col-span-12 p-4 bg-[#F4F3EE] border border-[#E5E3DB] space-y-3">
              <div className="flex items-center justify-between pb-1 border-b border-[#E5E3DB]">
                <label className="block text-[#141413] text-[11px] font-semibold uppercase">
                  Featured Cover Image
                </label>
                <span className="text-[10px] text-[#8C8C82]">Used for Homepage teasers and header hero banner</span>
              </div>
              <ImageUploaderField
                value={coverImage}
                onChange={handleCoverImageChange}
                caption={coverImageCaption}
                onCaptionChange={setCoverImageCaption}
                alt={coverImageAlt}
                onAltChange={setCoverImageAlt}
                enableCrop
                crop={coverImageCrop}
                onCropChange={setCoverImageCrop}
                cropModalTitle="Edit Featured Cover Image Crop"
                cropModalSubtitle="Featured cover framing only • Original R2 image & body images remain unedited"
                placeholder="https://... or upload an archival cover image"
              />
            </div>
          </div>
        </section>

        {/* Section 4: Universal Content Blocks */}
        <section className="bg-[#FBFBFA] border border-[#E5E3DB] p-6 space-y-6">
          <div className="pb-3 border-b border-[#E5E3DB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-serif text-base text-[#141413] font-medium flex items-center space-x-2">
                <Layers className="w-4 h-4 text-[#9E2A2B]" />
                <span>4. Archival Content Blocks ({blocks.length})</span>
              </h3>
              <span className="text-[10px] text-[#8C8C82]">
                Core authoring primitives: Text, Image, Two Images, and Pullquote.
              </span>
            </div>

            {/* Quick Add Buttons: 4 Core Primitives */}
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => addBlock({ type: 'text', content: '' })}
                className="px-2.5 py-1 bg-[#F4F3EE] border border-[#E5E3DB] hover:border-[#141413] flex items-center space-x-1.5 transition-colors font-medium text-[#141413]"
              >
                <AlignLeft className="w-3 h-3 text-[#9E2A2B]" />
                <span>+ Text</span>
              </button>
              <button
                type="button"
                onClick={() => addBlock({ type: 'image', url: '', caption: '', alt: '' })}
                className="px-2.5 py-1 bg-[#F4F3EE] border border-[#E5E3DB] hover:border-[#141413] flex items-center space-x-1.5 transition-colors font-medium text-[#141413]"
              >
                <ImageIcon className="w-3 h-3 text-[#9E2A2B]" />
                <span>+ Image</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  addBlock({
                    type: 'two_column_images',
                    url1: '',
                    caption1: '',
                    url2: '',
                    caption2: '',
                  })
                }
                className="px-2.5 py-1 bg-[#F4F3EE] border border-[#E5E3DB] hover:border-[#141413] flex items-center space-x-1.5 transition-colors font-medium text-[#141413]"
              >
                <Columns className="w-3 h-3 text-[#9E2A2B]" />
                <span>+ Two Images</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  addBlock({
                    type: 'gallery',
                    images: [],
                    display: 'grid',
                  })
                }
                className="px-2.5 py-1 bg-[#F4F3EE] border border-[#E5E3DB] hover:border-[#141413] flex items-center space-x-1.5 transition-colors font-medium text-[#141413]"
              >
                <ImagesIcon className="w-3 h-3 text-[#9E2A2B]" />
                <span>+ Photo Gallery</span>
              </button>
              <button
                type="button"
                onClick={() => addBlock({ type: 'pullquote', quote: '', attribution: '' })}
                className="px-2.5 py-1 bg-[#F4F3EE] border border-[#E5E3DB] hover:border-[#141413] flex items-center space-x-1.5 transition-colors font-medium text-[#141413]"
              >
                <Quote className="w-3 h-3 text-[#9E2A2B]" />
                <span>+ Pullquote</span>
              </button>
            </div>
          </div>

          {/* Block List */}
          <div className="space-y-4">
            {blocks.map((block, idx) => (
              <div
                key={idx}
                className="p-4 bg-[#F4F3EE] border border-[#E5E3DB] space-y-3 relative group"
              >
                <div className="flex items-center justify-between text-[#8C8C82] pb-2 border-b border-[#E5E3DB]">
                  <span className="font-semibold text-[#141413] text-xs">
                    BLOCK {idx + 1}: {block.type.toUpperCase().replace(/_/g, ' ')}
                  </span>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() => moveBlock(idx, 'up')}
                      disabled={idx === 0}
                      className="p-1 hover:bg-[#EAE8E0] text-[#6E6E66] disabled:opacity-30"
                      title="Move Up"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveBlock(idx, 'down')}
                      disabled={idx === blocks.length - 1}
                      className="p-1 hover:bg-[#EAE8E0] text-[#6E6E66] disabled:opacity-30"
                      title="Move Down"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeBlock(idx)}
                      className="p-1 hover:bg-red-50 text-red-700 ml-2"
                      title="Delete Block"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Block Editors */}
                {(block.type === 'paragraph' || block.type === 'text') && (
                  <FormattedTextarea
                    rows={6}
                    value={block.content}
                    onChange={(val) => updateBlockAt(idx, { ...block, content: val })}
                    placeholder="Write or paste text, stanzas, or narrative prose..."
                    label="Text Content"
                  />
                )}

                {block.type === 'pullquote' && (
                  <div className="space-y-2">
                    <FormattedTextarea
                      rows={2}
                      value={block.quote}
                      onChange={(val) => updateBlockAt(idx, { ...block, quote: val })}
                      placeholder="Emphasized pullquote or excerpt..."
                      className="w-full p-2.5 bg-[#FBFBFA] border border-[#E5E3DB] font-serif text-lg text-[#141413]"
                      italicFont={true}
                      label="Pullquote Text"
                    />
                    <input
                      type="text"
                      value={block.attribution || ''}
                      onChange={(e) => updateBlockAt(idx, { ...block, attribution: e.target.value })}
                      placeholder="Attribution / Citation source (optional)"
                      className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] text-[#6E6E66]"
                    />
                  </div>
                )}

                {block.type === 'image' && (
                  <ImageUploaderField
                    value={block.url}
                    onChange={(url) => updateBlockAt(idx, { ...block, url })}
                    caption={block.caption}
                    onCaptionChange={(caption) => updateBlockAt(idx, { ...block, caption })}
                    alt={block.alt}
                    onAltChange={(alt) => updateBlockAt(idx, { ...block, alt })}
                    scanInfo={block.scanInfo}
                    onScanInfoChange={(scanInfo) => updateBlockAt(idx, { ...block, scanInfo })}
                    placeholder="https://... or upload an archival document image"
                  />
                )}

                {block.type === 'two_column_images' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-3 bg-[#FBFBFA] border border-[#E5E3DB] space-y-2">
                      <span className="text-[10px] text-[#8C8C82] uppercase tracking-wider block font-semibold">
                        Column 1 Image
                      </span>
                      <ImageUploaderField
                        value={block.url1}
                        onChange={(url1) => updateBlockAt(idx, { ...block, url1 })}
                        caption={block.caption1}
                        onCaptionChange={(caption1) => updateBlockAt(idx, { ...block, caption1 })}
                        placeholder="Image 1 URL or upload"
                      />
                    </div>
                    <div className="p-3 bg-[#FBFBFA] border border-[#E5E3DB] space-y-2">
                      <span className="text-[10px] text-[#8C8C82] uppercase tracking-wider block font-semibold">
                        Column 2 Image
                      </span>
                      <ImageUploaderField
                        value={block.url2}
                        onChange={(url2) => updateBlockAt(idx, { ...block, url2 })}
                        caption={block.caption2}
                        onCaptionChange={(caption2) => updateBlockAt(idx, { ...block, caption2 })}
                        placeholder="Image 2 URL or upload"
                      />
                    </div>
                  </div>
                )}

                {block.type === 'gallery' && (
                  <GalleryBlockEditor
                    block={block}
                    onChange={(updated) => updateBlockAt(idx, updated)}
                  />
                )}

                {block.type === 'fragment' && (
                  <div className="space-y-2">
                    <FormattedTextarea
                      rows={2}
                      value={block.note}
                      onChange={(val) => updateBlockAt(idx, { ...block, note: val })}
                      placeholder="Fragment text or field notation..."
                      className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] font-serif text-base text-[#141413]"
                      italicFont={true}
                      label="Fragment Note"
                    />
                    <input
                      type="text"
                      value={block.source || ''}
                      onChange={(e) => updateBlockAt(idx, { ...block, source: e.target.value })}
                      placeholder="Source / Notebook reference"
                      className="w-full p-1.5 bg-[#FBFBFA] border border-[#E5E3DB] text-[#6E6E66]"
                    />
                  </div>
                )}

                {block.type === 'observation' && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={block.coordinates || ''}
                      onChange={(e) => updateBlockAt(idx, { ...block, coordinates: e.target.value })}
                      placeholder="Coordinates or site indicator (e.g. 45.4408° N, 12.3155° E)"
                      className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB]"
                    />
                    <FormattedTextarea
                      rows={2}
                      value={block.text}
                      onChange={(val) => updateBlockAt(idx, { ...block, text: val })}
                      placeholder="Observation narrative..."
                      className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB] font-serif text-sm text-[#141413]"
                      label="Observation Narrative"
                    />
                  </div>
                )}

                {block.type === 'list' && (
                  <div className="space-y-2">
                    <div className="space-y-1.5">
                      {block.items.map((item, itemIdx) => (
                        <div key={itemIdx} className="flex items-center space-x-2">
                          <span className="text-[#8C8C82]">•</span>
                          <input
                            type="text"
                            value={item}
                            onChange={(e) => {
                              const copy = [...block.items];
                              copy[itemIdx] = e.target.value;
                              updateBlockAt(idx, { ...block, items: copy });
                            }}
                            className="w-full p-1.5 bg-[#FBFBFA] border border-[#E5E3DB]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const copy = block.items.filter((_, i) => i !== itemIdx);
                              updateBlockAt(idx, { ...block, items: copy });
                            }}
                            className="text-red-700 hover:text-red-900 p-1"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateBlockAt(idx, { ...block, items: [...block.items, 'New list item'] })
                      }
                      className="text-[11px] text-[#9E2A2B] hover:underline"
                    >
                      + Add List Item
                    </button>
                  </div>
                )}

                {block.type === 'reference' && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={block.citation}
                      onChange={(e) => updateBlockAt(idx, { ...block, citation: e.target.value })}
                      placeholder="Bibliographic citation / archival source"
                      className="w-full p-2 bg-[#FBFBFA] border border-[#E5E3DB]"
                    />
                    <input
                      type="text"
                      value={block.link || ''}
                      onChange={(e) => updateBlockAt(idx, { ...block, link: e.target.value })}
                      placeholder="External reference URL (optional)"
                      className="w-full p-1.5 bg-[#FBFBFA] border border-[#E5E3DB]"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Section 5: Cross-Reference Relations */}
        <section className="bg-[#FBFBFA] border border-[#E5E3DB] p-6 space-y-4">
          <div className="pb-3 border-b border-[#E5E3DB] flex items-center justify-between">
            <h3 className="font-serif text-base text-[#141413] font-medium flex items-center space-x-2">
              <FileText className="w-4 h-4 text-[#9E2A2B]" />
              <span>5. Cross-Referenced Entries & Studies</span>
            </h3>
            <span className="text-[10px] text-[#8C8C82] uppercase">Cross-Disciplinary Web</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Related Studies */}
            <div className="space-y-2">
              <label className="block text-[#8C8C82] text-[10px] uppercase">
                Cross-Referenced Studies ({relatedStudyIds.length})
              </label>
              <div className="max-h-48 overflow-y-auto border border-[#E5E3DB] p-2 bg-[#F4F3EE] space-y-1">
                {studies.map((s) => {
                  const checked = relatedStudyIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className="flex items-center space-x-2 text-xs p-1.5 hover:bg-[#FBFBFA] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          if (checked) {
                            setRelatedStudyIds(relatedStudyIds.filter((id) => id !== s.id));
                          } else {
                            setRelatedStudyIds([...relatedStudyIds, s.id]);
                          }
                        }}
                      />
                      <span className="truncate">{s.title}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Related Entries */}
            <div className="space-y-2">
              <label className="block text-[#8C8C82] text-[10px] uppercase">
                Cross-Referenced Archival Entries ({relatedEntryIds.length})
              </label>
              <div className="max-h-48 overflow-y-auto border border-[#E5E3DB] p-2 bg-[#F4F3EE] space-y-1">
                {entries
                  .filter((e) => e.id !== initialEntry?.id)
                  .map((e) => {
                    const checked = relatedEntryIds.includes(e.id);
                    return (
                      <label
                        key={e.id}
                        className="flex items-center space-x-2 text-xs p-1.5 hover:bg-[#FBFBFA] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            if (checked) {
                              setRelatedEntryIds(relatedEntryIds.filter((id) => id !== e.id));
                            } else {
                              setRelatedEntryIds(
                                normalizeRelatedEntryIds([...relatedEntryIds, e.id], initialEntry?.id)
                              );
                            }
                          }}
                        />
                        <span className="text-[#8C8C82] shrink-0">#{e.entryNumber}</span>
                        <span className="truncate">{e.title}</span>
                      </label>
                    );
                  })}
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Action Footer */}
        <div className="pt-4 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#E5E3DB]">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 border border-[#E5E3DB] bg-[#FBFBFA] hover:bg-[#EAE8E0] text-[#6E6E66] transition-colors"
          >
            Cancel & Return
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowReaderPreview(true)}
              className="px-4 py-2 border border-[#E5E3DB] bg-[#FBFBFA] hover:border-[#141413] text-[#141413] flex items-center space-x-1.5 transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-[#9E2A2B]" />
              <span>Reader Preview</span>
            </button>

            {!isEditing ? (
              <>
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, 'draft')}
                  disabled={isSaving}
                  className="px-4 py-2 border border-[#D5D3CB] bg-[#FBFBFA] hover:border-[#141413] text-[#141413] font-medium transition-colors disabled:opacity-50"
                  title="Save as Draft (Assigns accession number, excluded from public archive)"
                >
                  {isSaving ? 'Saving...' : 'Save as Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, 'published')}
                  disabled={isSaving}
                  className="px-6 py-2 bg-[#9E2A2B] hover:bg-[#801C1D] text-[#FBFBFA] flex items-center space-x-2 font-medium transition-colors disabled:opacity-50"
                  title="Publish Entry (Assigns accession number and publishes publicly)"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? 'Publishing...' : 'Publish Entry'}</span>
                </button>
              </>
            ) : visibility === 'draft' ? (
              <>
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, 'draft')}
                  disabled={isSaving}
                  className="px-4 py-2 border border-[#D5D3CB] bg-[#FBFBFA] hover:border-[#141413] text-[#141413] font-medium transition-colors disabled:opacity-50"
                  title="Save changes and keep in Draft state"
                >
                  {isSaving ? 'Saving...' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, 'published')}
                  disabled={isSaving}
                  className="px-6 py-2 bg-[#9E2A2B] hover:bg-[#801C1D] text-[#FBFBFA] flex items-center space-x-2 font-medium transition-colors disabled:opacity-50"
                  title="Publish Draft to Public Archive"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? 'Publishing...' : 'Publish Entry'}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, 'draft')}
                  disabled={isSaving}
                  className="px-4 py-2 bg-[#FAF0E6] border border-[#FDE68A] hover:border-[#B45309] text-[#B45309] transition-colors disabled:opacity-50"
                  title="Revert published entry back to Draft (unlisted from public archive)"
                >
                  {isSaving ? 'Updating...' : 'Move to Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSubmit(undefined, 'published')}
                  disabled={isSaving}
                  className="px-6 py-2 bg-[#9E2A2B] hover:bg-[#801C1D] text-[#FBFBFA] flex items-center space-x-2 font-medium transition-colors disabled:opacity-50"
                  title="Save changes to published entry"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSaving ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </form>

      {/* Live Reader Preview Modal */}
      {showReaderPreview && (
        <EntryReaderPreview
          entry={{
            id: initialEntry?.id,
            slug: slug || 'preview-entry',
            entryNumber,
            collectionId,
            studyId,
            title: title || 'Untitled Entry',
            subtitle,
            ruiRevision: ruiRevision ? (ruiRevision as RuiRevision) : null,
            medium:
              mediumChoice === '__custom__'
                ? customMedium
                : mediumChoice !== '__none__'
                ? mediumChoice
                : 'Research / Inquiry',
            createdDate: formatFullDate(createdDate) || createdDate,
            publishedDate: formatFullDate(createdDate) || createdDate,
            displayDate,
            location,
            threadIds,
            relatedStudyIds,
            relatedEntryIds,
            summary,
            excerpt: summary,
            blocks,
            visibility,
            featuredOnHome,
            homeLayoutWeight,
            coverImage,
            coverImageCaption,
            coverImageAlt,
            coverImageCrop: coverImage.trim() ? coverImageCrop : undefined,
            metadata: {
              ...(readingTime ? { readingTime } : {}),
              ...(dimensions ? { dimensions } : {}),
              ...(edition ? { edition } : {}),
              ...(location ? { location } : {}),
            },
          }}
          collection={collections.find((c) => c.id === collectionId)}
          study={studies.find((s) => s.id === studyId)}
          threads={threads.filter((t) => threadIds.includes(t.id))}
          relatedStudies={studies.filter((s) => relatedStudyIds.includes(s.id))}
          relatedEntries={entries.filter(
            (e) => e.id !== initialEntry?.id && relatedEntryIds.includes(e.id) && e.visibility === 'published'
          )}
          onClose={() => setShowReaderPreview(false)}
        />
      )}
    </div>
  );
};
