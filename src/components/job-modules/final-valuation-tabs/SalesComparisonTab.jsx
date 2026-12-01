import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { supabase, interpretCodes, getRawDataForJob, getAssessmentYear, getSalesWindowYear } from '../../../lib/supabaseClient';
import { Search, X, Upload, Sliders, FileText, BarChart3, Download, List, CheckCircle, XCircle, ChevronDown, ChevronRight, Scale, Pin, PinOff, Archive, Pencil, Info } from 'lucide-react';
import * as XLSX from 'xlsx';
import AdjustmentsTab from './AdjustmentsTab';
import DetailedAppraisalGrid from './DetailedAppraisalGrid';
import VacantLandAppraisalTab from './VacantLandAppraisalTab';
import AppellantEvidencePanel from './AppellantEvidencePanel';
import ManageResultSetsTab from './ManageResultSetsTab';
import ScanMaskedSalesModal from './ScanMaskedSalesModal';
import ManualSalesModal from './ManualSalesModal';
import { distanceMiles } from '../../AppealMap';
import { getMiscCodes, buildMiscDescriptions, miscCodeLabel } from '../../../lib/miscCodes';
import { displaySalesNu } from '../../../lib/unmaskedSales';

const SalesComparisonTab = ({ jobData, properties, hpiData, marketLandData = {}, onUpdateJobCache, isJobContainerLoading = false, tenantConfig = null, initialManualSubject = null, onManualSubjectConsumed = null, initialAppealSubjects = null, initialBracket = null, patchPropertiesWithMarketAnalysis = null }) => {
  // ==================== NESTED TAB STATE ====================
  const [activeSubTab, setActiveSubTab] = useState('search');
  // Scan Masked Sales modal (BRT only) — Sales Pool surface, tight user window
  const [showMaskedModal, setShowMaskedModal] = useState(false);
  // Manual Sales modal (Microsystems) — for manually entering historical sales
  const [showManualSalesModal, setShowManualSalesModal] = useState(false);
  // Toast notification for surgical patch status
  const [patchToast, setPatchToast] = useState(null);
  const resultsRef = React.useRef(null);
  const detailedResultsRef = React.useRef(null);
  const [codeDefinitions, setCodeDefinitions] = useState(null);
  // Current Assessment source: 'mod' (values_mod_total, default) or 'cama' (values_cama_total).
  // Persisted to job_settings under key 'current_assessment_source'. Same setting is read
  // by AppellantEvidencePanel so toggling here syncs to the Detailed view (and vice-versa).
  const [assmtSource, setAssmtSource] = useState('mod');
  const getCurrentAssmt = useCallback((subj) => {
    if (!subj) return 0;
    if (assmtSource === 'cama') return Number(subj.values_cama_total || subj.values_mod_total || 0);
    return Number(subj.values_mod_total || subj.values_cama_total || 0);
  }, [assmtSource]);
  
  // ==================== SUBJECT PROPERTIES STATE ====================
  const [subjectVCS, setSubjectVCS] = useState([]);
  const [subjectTypeUse, setSubjectTypeUse] = useState([]);
  const [manualProperties, setManualProperties] = useState([]);
  const [showManualEntryModal, setShowManualEntryModal] = useState(false);
  const [manualBlockLot, setManualBlockLot] = useState({ block: '', lot: '', qualifier: '' });
  const [pendingBlockLotRows, setPendingBlockLotRows] = useState([]); // Inline editable rows
  
  // ==================== COMPARABLE FILTERS STATE ====================
  // Calculate CSP date range on mount
  const getCSPDateRange = useCallback(() => {
    const baseYear = jobData?.end_date ? getAssessmentYear(jobData.end_date) : null;
    const assessmentYear = getSalesWindowYear(jobData, baseYear);
    if (!assessmentYear) return { start: '', end: '' };
    return {
      start: new Date(assessmentYear - 1, 9, 1).toISOString().split('T')[0], // 10/1 prior year
      end: new Date(assessmentYear, 9, 31).toISOString().split('T')[0] // 10/31 assessment year
    };
  }, [jobData?.end_date, jobData?.status, jobData?.organization_id]);

  const cspDateRange = useMemo(() => getCSPDateRange(), [getCSPDateRange]);

  const [compFilters, setCompFilters] = useState({
    adjustmentBracket: '', // '' (unselected), 'auto', or 'bracket_0', 'bracket_1', etc.
    autoAdjustment: false, // Auto checkbox - default OFF
    salesCodes: ['00', '0', '07', '7', '32', '33', '3', '36'], // CSP default codes (includes both padded BRT and unpadded Microsystems formats, plus farm sales code 33)
    salesDateStart: cspDateRange.start,
    salesDateEnd: cspDateRange.end,
    vcs: [],
    sameVCS: true, // Default checked
    // Distance filter — Haversine miles from subject. 0 / blank = no filter.
    // Only applied when the subject (and the comp being tested) both have
    // lat/lng. Gated in the UI so a non-geocoded subject can't enable it.
    maxDistanceMiles: '',
    neighborhood: [],
    sameNeighborhood: false,
    // Lot Size filter
    lotAcreMin: '',
    lotAcreMax: '',
    sameLotSize: false, // OR Similar Lot Size
    // Year Built filter
    builtWithinYears: 25,
    useBuiltRange: false,
    builtYearMin: '',
    builtYearMax: '',
    // Size (SFLA) filter
    sizeWithinSqft: 500,
    useSizeRange: false,
    sizeMin: '',
    sizeMax: '',
    // Attribute filters
    zone: [],
    sameZone: false,
    buildingClass: [],
    sameBuildingClass: false,
    typeUse: [],
    sameTypeUse: true, // Default checked
    style: [],
    sameStyle: true, // Default checked
    model: [],
    sameModel: false,
    misc: [],
    matchMiscSubject: false,
    storyHeight: [],
    sameStoryHeight: false,
    view: [],
    sameView: false,
    // Tolerance filters
    individualAdjPct: 0,
    netAdjPct: 0,
    grossAdjPct: 0,
    farmSalesMode: false // When enabled, farm subjects only compare to farm comps and use combined 3A+3B lot size
  });
  
  // ==================== EVALUATION STATE ====================
  const [evaluationMode, setEvaluationMode] = useState('fresh'); // 'fresh' or 'keep'
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evaluationProgress, setEvaluationProgress] = useState({ current: 0, total: 0 });
  const cancelEvaluationRef = React.useRef(false);
  const [preEvalCheck, setPreEvalCheck] = useState(null); // { configMissing, adjustmentsMissing } | null
  const [evaluationResults, setEvaluationResults] = useState(null);
  const [savedEvaluations, setSavedEvaluations] = useState([]); // Set-aside evaluations from DB
  const [savedResultSets, setSavedResultSets] = useState([]); // Named result sets from DB
  const [setAsideSubjectIds, setSetAsideSubjectIds] = useState(new Set()); // IDs of set-aside subjects
  const [showAllResults, setShowAllResults] = useState(true); // Toggle: show all vs remaining only
  const [selectedForSetAside, setSelectedForSetAside] = useState(new Set()); // Per-row checkbox for set-aside
  const [adjustmentGrid, setAdjustmentGrid] = useState([]);
  const [customBrackets, setCustomBrackets] = useState([]);
  const [bracketMappings, setBracketMappings] = useState([]);
  const [minCompsForSuccess, setMinCompsForSuccess] = useState(3); // User-selectable threshold
  const [summarySort, setSummarySort] = useState({ field: 'property_vcs', dir: 'asc' }); // Summary tab sort
  const [savedPoolOverrideSets, setSavedPoolOverrideSets] = useState([]); // Saved pool override sets from DB

  // ==================== PINNED COMPS (per-subject, localStorage only) ====================
  // Shape: { [subjectId]: string[] of pinned comp property ids }
  const pinnedCompsKey = useMemo(
    () => `cme_pinned_comps_${jobData?.id || 'default'}`,
    [jobData?.id]
  );
  const [pinnedComps, setPinnedComps] = useState({});

  // Load pins from localStorage on mount / job change
  useEffect(() => {
    try {
      const raw = localStorage.getItem(pinnedCompsKey);
      setPinnedComps(raw ? JSON.parse(raw) : {});
    } catch (_) {
      setPinnedComps({});
    }
  }, [pinnedCompsKey]);

  // Persist pins whenever they change
  useEffect(() => {
    try {
      localStorage.setItem(pinnedCompsKey, JSON.stringify(pinnedComps));
    } catch (_) { /* quota or serialization issue - ignore */ }
  }, [pinnedComps, pinnedCompsKey]);

  const isCompPinned = (subjectId, compId) => {
    if (!subjectId || !compId) return false;
    return (pinnedComps[subjectId] || []).includes(String(compId));
  };

  const toggleCompPin = (subjectId, compId) => {
    if (!subjectId || !compId) return;
    setPinnedComps(prev => {
      const cur = new Set((prev[subjectId] || []).map(String));
      const idStr = String(compId);
      if (cur.has(idStr)) cur.delete(idStr); else cur.add(idStr);
      const next = { ...prev };
      if (cur.size === 0) {
        delete next[subjectId];
      } else {
        next[subjectId] = Array.from(cur);
      }
      return next;
    });
  };

  const clearPinsForSubject = (subjectId) => {
    if (!subjectId) return;
    setPinnedComps(prev => {
      if (!prev[subjectId]) return prev;
      const next = { ...prev };
      delete next[subjectId];
      return next;
    });
  };

  // Manual entry state for detailed tab
  const [manualSubject, setManualSubject] = useState({ block: '', lot: '', qualifier: '' });
  const [manualComps, setManualComps] = useState([
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' }
  ]);
  const [manualEvaluationResult, setManualEvaluationResult] = useState(null);
  const [isManualEvaluating, setIsManualEvaluating] = useState(false);
  const [editingResultIndex, setEditingResultIndex] = useState(null); // Track which result row is being edited

  // Comp browser modal (Detailed tab) — lets users hand-pick comps from the
  // sales pool without leaving Detailed. Shares filter state with Sales Pool.
  const [compBrowserOpen, setCompBrowserOpen] = useState(false);
  const [compBrowserSelected, setCompBrowserSelected] = useState([]); // ordered array of _poolKey
  const [compBrowserShowAll, setCompBrowserShowAll] = useState(false); // false = green (included) only
  const [compBrowserSearch, setCompBrowserSearch] = useState('');
  const [compBrowserRadius, setCompBrowserRadius] = useState(''); // miles; '' = no radius filter
  const [compBrowserSort, setCompBrowserSort] = useState({ key: 'sales_date', dir: 'desc' });
  // The table's own horizontal scrollbar sits at the bottom of the scroll area, so on a
  // large town it's below the fold until you scroll all the way down. These drive a second
  // scrollbar pinned above the header that mirrors it.
  const compBrowserScrollRef = useRef(null);
  const compBrowserTopScrollRef = useRef(null);
  const compBrowserTableRef = useRef(null);
  const [compBrowserScrollWidth, setCompBrowserScrollWidth] = useState(0);

  // Tracks which saved result set (if any) is currently loaded. When set,
  // "Evaluate and update" in Detailed will write back to this row in
  // job_cme_result_sets so the user doesn't have to switch tabs and re-save.
  // Cleared on fresh evaluation runs that don't originate from a saved set.
  const [activeResultSetId, setActiveResultSetId] = useState(null);
  const [activeResultSetName, setActiveResultSetName] = useState(null);

  // Inline rename state for saved-result-set chips.
  // editingChipId === rs.id while the user is editing that chip's name.
  const [editingChipId, setEditingChipId] = useState(null);
  const [editingChipName, setEditingChipName] = useState('');

  // crossSetDupes: Map<composite_key, Array<{ id, name, created_at }>>
  // Computed whenever the active result set changes. Lets the UI annotate
  // subjects that also appear in OTHER saved result sets for this job.
  const [crossSetDupes, setCrossSetDupes] = useState(new Map());

  // Appellant evidence panel state for the Detailed sub-tab.
  // Fetched fresh from appeal_log whenever the evaluated subject changes,
  // so saves done in AppealLog show up here and vice versa.
  const [detailedAppealRow, setDetailedAppealRow] = useState(null);
  const [detailedAppealLoading, setDetailedAppealLoading] = useState(false);
  // null = use default (expanded if appeal exists, collapsed if draft); user override otherwise.
  const [detailedEvidenceExpanded, setDetailedEvidenceExpanded] = useState(null);

  // Map of property_composite_key -> { appealNumber, compsCount, hasAppeal } so the
  // Search & Results table can show an Evidence Y/N badge per subject.
  const [appealEvidenceMap, setAppealEvidenceMap] = useState(new Map());
  React.useEffect(() => {
    if (!jobData?.id) return;
    let cancelled = false;
    supabase
      .from('appeal_log')
      .select('property_composite_key, appeal_number, appellant_comps')
      .eq('job_id', jobData.id)
      .then(({ data }) => {
        if (cancelled) return;
        const m = new Map();
        (data || []).forEach(row => {
          if (!row.property_composite_key) return;
          m.set(row.property_composite_key, {
            appealNumber: row.appeal_number,
            compsCount: Array.isArray(row.appellant_comps) ? row.appellant_comps.length : 0
          });
        });
        setAppealEvidenceMap(m);
      });
    return () => { cancelled = true; };
  }, [jobData?.id, detailedAppealRow]);
  React.useEffect(() => {
    const compositeKey = manualEvaluationResult?.subject?.property_composite_key;
    if (!compositeKey || !jobData?.id) {
      setDetailedAppealRow(null);
      return;
    }
    let cancelled = false;
    setDetailedAppealLoading(true);
    supabase
      .from('appeal_log')
      .select('id, appeal_number, appeal_year, property_block, property_lot, property_qualifier, property_location, property_composite_key, appellant_comps, appellant_comps_updated_at, farm_mode')
      .eq('job_id', jobData.id)
      .eq('property_composite_key', compositeKey)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setDetailedAppealRow(data || null);
      })
      .finally(() => {
        if (!cancelled) setDetailedAppealLoading(false);
      });
    return () => { cancelled = true; };
  }, [manualEvaluationResult?.subject?.property_composite_key, jobData?.id]);

  // Cross-set duplicate map loader. Whenever the active result set changes,
  // fetch every OTHER saved set's subject composite_keys and build:
  //   Map<composite_key, [{ id, name, created_at }, ...]>
  // sorted most-recent-first. Purely informational — the UI uses it to
  // render a small note next to subjects that also appear elsewhere.
  React.useEffect(() => {
    if (!jobData?.id || !activeResultSetId) {
      setCrossSetDupes(new Map());
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('job_cme_result_sets')
          .select('id, name, created_at, results')
          .eq('job_id', jobData.id)
          .neq('id', activeResultSetId)
          .is('archived_at', null);
        if (error) throw error;
        if (cancelled) return;
        const map = new Map();
        (data || []).forEach(row => {
          const rs = { id: row.id, name: row.name, created_at: row.created_at };
          (row.results || []).forEach(r => {
            const key = r?.subject?.property_composite_key;
            if (!key) return;
            if (!map.has(key)) map.set(key, []);
            map.get(key).push(rs);
          });
        });
        // Sort each bucket by created_at desc so [0] is the most recent.
        map.forEach(arr => {
          arr.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
        });
        setCrossSetDupes(map);
      } catch (err) {
        console.warn('Cross-set dupes load failed:', err?.message);
        if (!cancelled) setCrossSetDupes(new Map());
      }
    })();
    return () => { cancelled = true; };
  }, [jobData?.id, activeResultSetId, savedResultSets.length]);

  // Vacant land appraisal state
  const [vacantLandSubject, setVacantLandSubject] = useState({ block: '', lot: '', qualifier: '' });
  const [vacantLandComps, setVacantLandComps] = useState([
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' },
    { block: '', lot: '', qualifier: '' }
  ]);
  const [vacantLandEvaluating, setVacantLandEvaluating] = useState(false);
  const [vacantLandResult, setVacantLandResult] = useState(null);

  // ==================== APPEAL LOG → CME NAVIGATION ====================
  useEffect(() => {
    if (initialManualSubject && initialManualSubject.block) {
      setManualSubject({
        block: initialManualSubject.block,
        lot: initialManualSubject.lot || '',
        qualifier: initialManualSubject.qualifier || ''
      });
      setActiveSubTab('detailed');
      if (onManualSubjectConsumed) onManualSubjectConsumed();
    }
  }, [initialManualSubject]); // eslint-disable-line react-hooks/exhaustive-deps

  // ==================== APPEAL LOG → CME BATCH NAVIGATION ====================
  useEffect(() => {
    if (!initialAppealSubjects || initialAppealSubjects.length === 0) return;

    // Convert subjects array to block-lot-qualifier key format
    // matching existing manualProperties format: "block-lot-qualifier"
    const keys = initialAppealSubjects.map(s => {
      const block = (s.block || '').trim();
      const lot = (s.lot || '').trim();
      const qual = (s.qualifier || '').trim();
      return qual ? `${block}-${lot}-${qual}` : `${block}-${lot}-`;
    }).filter(k => k && k !== '--');

    // Populate manualProperties with all appeal subjects
    setManualProperties(keys);

    // Pre-set adjustment bracket if provided.
    // Appeal Log abbreviates bracket labels ("$200K-$299K", "Under $100K",
    // "$2M+") to fit its narrow column, while CME's CME_BRACKETS uses the
    // full form ("$200,000-$299,999", "up to $99,999", "Over $2,000,000").
    // A literal label compare always missed and the bracket never
    // pre-selected. Both arrays share identical `min` values though, so
    // we fall back to parsing the abbreviated label's leading dollar
    // amount and matching by `min` when the label compare misses.
    if (initialBracket) {
      let bracketIndex = CME_BRACKETS.findIndex(b => b.label === initialBracket);
      if (bracketIndex === -1 && typeof initialBracket === 'string') {
        const parseAppealLogBracketMin = (label) => {
          if (!label) return null;
          if (/^under/i.test(label)) return 0;            // "Under $100K"
          if (/\$?2M\+/i.test(label)) return 2000000;     // "$2M+"
          const m = label.match(/\$?([\d.]+)\s*([KM])/i); // "$1.5M-$1.99M" → 1.5M
          if (!m) return null;
          let n = parseFloat(m[1]);
          if (Number.isNaN(n)) return null;
          const unit = (m[2] || '').toUpperCase();
          if (unit === 'K') n *= 1000;
          else if (unit === 'M') n *= 1000000;
          return Math.round(n);
        };
        const min = parseAppealLogBracketMin(initialBracket);
        if (min != null) {
          bracketIndex = CME_BRACKETS.findIndex(b => b.min === min);
        }
      }
      const bracketKey = bracketIndex >= 0
        ? `bracket_${bracketIndex}`
        : null;

      if (bracketKey) {
        setCompFilters(prev => ({
          ...prev,
          adjustmentBracket: bracketKey,
          autoAdjustment: false
        }));
      }
    }

    // Switch to search tab so user sees the subject list
    // and can run evaluation
    setActiveSubTab('search');

    // Clear navigation target
    if (onManualSubjectConsumed) onManualSubjectConsumed();

  }, [initialAppealSubjects]); // eslint-disable-line react-hooks/exhaustive-deps

  // ==================== SALES POOL STATE ====================
  const [salesPoolOverrides, setSalesPoolOverrides] = useState({}); // { compositeKey: true/false }
  const [salesPoolSort, setSalesPoolSort] = useState({ field: 'sales_date', dir: 'desc' });
  const [manualSalesData, setManualSalesData] = useState([]); // Loaded manual sales (Microsystems)
  const [salesPoolSearch, setSalesPoolSearch] = useState('');
  // Staged filter inputs (not applied until user clicks Filter)
  const [stagedDateStart, setStagedDateStart] = useState(compFilters.salesDateStart);
  const [stagedDateEnd, setStagedDateEnd] = useState(compFilters.salesDateEnd);
  const [stagedSearch, setStagedSearch] = useState('');
  const [poolAnalyticsExpanded, setPoolAnalyticsExpanded] = useState({ vcs: false, style: false, typeUse: false, view: false });
  // Pool display filters (filter the table view, not inclusion logic)
  const [poolFilterVCS, setPoolFilterVCS] = useState([]);
  const [poolFilterType, setPoolFilterType] = useState([]);
  const [poolFilterStyle, setPoolFilterStyle] = useState([]);
  const [poolFilterModel, setPoolFilterModel] = useState([]);
  const [poolFilterMisc, setPoolFilterMisc] = useState([]);
  const [poolFilterView, setPoolFilterView] = useState([]);
  // Bedroom counts are numbers, so chips hold numbers here rather than code strings.
  const [poolFilterBeds, setPoolFilterBeds] = useState([]);

  const vendorType = jobData?.vendor_type || 'BRT';

  // ==================== CODE CONFIGURATION ====================
  const [codeConfig, setCodeConfig] = useState({
    miscellaneous: [],
    land_positive: [],
    land_negative: []
  });

  // ==================== GARAGE THRESHOLDS ====================
  const [garageThresholds, setGarageThresholds] = useState({
    one_car_max: 399,
    two_car_max: 799,
    three_car_max: 999
  });

  // Detached item condition multipliers
  const [detachedConditionMultipliers, setDetachedConditionMultipliers] = useState({
    poor_threshold: 0.25,
    poor_multiplier: 0.50,
    standard_multiplier: 1.00,
    excellent_threshold: 0.75,
    excellent_multiplier: 1.25
  });

  // Helper: Convert garage square footage to category number
  const getGarageCategory = useCallback((sqft) => {
    if (!sqft || sqft === 0) return 0; // NONE
    if (sqft <= garageThresholds.one_car_max) return 1; // ONE CAR
    if (sqft <= garageThresholds.two_car_max) return 2; // TWO CAR
    if (sqft <= garageThresholds.three_car_max) return 3; // THREE CAR
    return 4; // MULTI CAR
  }, [garageThresholds]);

  // Basement type config (set in AttributeCardsTab → Basement Type Config).
  // Mirrors the helper set in DetailedAppraisalGrid — see notes there.
  const basementTypeConfig = marketLandData?.basement_type_config || null;

  const getBasementCodeMode = useCallback((code) => {
    if (!code) return null;
    const cfg = basementTypeConfig?.codes?.[code.toString().trim().toUpperCase()];
    return cfg?.mode || null;
  }, [basementTypeConfig]);

  // True when SFLA already includes a living/heated basement and the
  // Finished Basement = Yes CME adjustment should therefore be suppressed.
  const treatedAsLivingInSFLA = useCallback((prop) => {
    if (!prop) return false;
    if (vendorType === 'BRT') {
      return getBasementCodeMode(prop.fin_basement_code_1) === 'living'
        || getBasementCodeMode(prop.fin_basement_code_2) === 'living';
    }
    if (vendorType === 'Microsystems') {
      const livingArea = Number(prop.living_basement_area) || 0;
      return livingArea > 0 && basementTypeConfig?.microsystemsMode === 'living';
    }
    return false;
  }, [vendorType, basementTypeConfig, getBasementCodeMode]);

  // Helper: Get adjusted SFLA. Honors basement_type_config first; falls back
  // to the legacy Franklin hardcode only when no config is set.
  const getAdjustedSFLA = useCallback((prop) => {
    if (!prop) return 0;
    // Prefer the centrally derived effective SFLA from JobContainer when present
    // — it already accounts for basement_type_config (living / subtract) AND
    // additional_card_handling_config (combine / separate) so every surface
    // stays in sync.
    if (Number.isFinite(Number(prop._effectiveSfla)) && Number(prop._effectiveSfla) > 0) {
      return Number(prop._effectiveSfla);
    }
    if (!prop.asset_sfla) return prop?.asset_sfla || 0;

    let sfla = Number(prop.asset_sfla) || 0;

    // Config-driven subtraction
    if (vendorType === 'BRT') {
      if (getBasementCodeMode(prop.fin_basement_code_1) === 'subtract') {
        sfla -= Number(prop.fin_basement_area_1) || 0;
      }
      if (getBasementCodeMode(prop.fin_basement_code_2) === 'subtract') {
        sfla -= Number(prop.fin_basement_area_2) || 0;
      }
    } else if (vendorType === 'Microsystems') {
      if (basementTypeConfig?.microsystemsMode === 'subtract' && prop.living_basement_area) {
        sfla -= Number(prop.living_basement_area) || 0;
      }
    }

    if (sfla !== Number(prop.asset_sfla)) return Math.max(0, sfla);

    // Legacy Franklin fallback — only when no config has been set
    const hasConfig = basementTypeConfig && (
      Object.keys(basementTypeConfig.codes || {}).length > 0 ||
      basementTypeConfig.microsystemsMode
    );
    const isFranklinJob = jobData?.municipality?.toLowerCase().includes('franklin');
    if (!hasConfig && isFranklinJob) {
      const code1 = (prop.fin_basement_code_1 || '').toString().trim().toUpperCase();
      const code2 = (prop.fin_basement_code_2 || '').toString().trim().toUpperCase();
      if ((code1.includes('02') || code1.includes('FIN B W/HEAT')) && prop.fin_basement_area_1) {
        sfla -= prop.fin_basement_area_1;
      }
      if ((code2.includes('02') || code2.includes('FIN B W/HEAT')) && prop.fin_basement_area_2) {
        sfla -= prop.fin_basement_area_2;
      }
      return Math.max(0, sfla);
    }

    return sfla;
  }, [jobData?.municipality, vendorType, basementTypeConfig, getBasementCodeMode]);

  // Load garage thresholds and detached condition multipliers on mount
  useEffect(() => {
    const loadThresholds = async () => {
      if (!jobData?.id) return;

      try {
        const { data, error } = await supabase
          .from('job_settings')
          .select('setting_key, setting_value')
          .eq('job_id', jobData.id)
          .in('setting_key', [
            'garage_threshold_one_car_max',
            'garage_threshold_two_car_max',
            'garage_threshold_three_car_max',
            'detached_condition_poor_threshold',
            'detached_condition_poor_multiplier',
            'detached_condition_standard_multiplier',
            'detached_condition_excellent_threshold',
            'detached_condition_excellent_multiplier'
          ]);

        if (error || !data) return;

        const newGarageThresholds = { ...garageThresholds };
        const newConditionMultipliers = { ...detachedConditionMultipliers };

        data.forEach(setting => {
          if (setting.setting_key.startsWith('garage_threshold_')) {
            const key = setting.setting_key.replace('garage_threshold_', '');
            newGarageThresholds[key] = parseInt(setting.setting_value, 10) || garageThresholds[key];
          } else if (setting.setting_key.startsWith('detached_condition_')) {
            const key = setting.setting_key.replace('detached_condition_', '');
            newConditionMultipliers[key] = parseFloat(setting.setting_value) || detachedConditionMultipliers[key];
          }
        });

        setGarageThresholds(newGarageThresholds);
        setDetachedConditionMultipliers(newConditionMultipliers);
      } catch (error) {
        // Silent error handling - don't interfere with job loading
        console.warn('⚠️ Thresholds loading error (non-critical):', error.message || error);
      }
    };

    // Wait for property loading to complete before loading settings
    if (!isJobContainerLoading) {
      loadThresholds();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobData?.id, isJobContainerLoading]);

  // Load Current Assessment source preference (synced with AppellantEvidencePanel).
  // Re-runs whenever the user re-enters this tab so a change made in Detailed
  // is reflected here on next mount.
  useEffect(() => {
    if (!jobData?.id) return;
    let cancelled = false;
    supabase
      .from('job_settings')
      .select('setting_value')
      .eq('job_id', jobData.id)
      .eq('setting_key', 'current_assessment_source')
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        const v = data?.setting_value;
        if (v === 'mod' || v === 'cama') setAssmtSource(v);
      });
    return () => { cancelled = true; };
  }, [jobData?.id]);

  // Live-sync: react when AppellantEvidencePanel (or another sibling) flips
  // the source while we're already mounted.
  useEffect(() => {
    const handler = (e) => {
      if (!e?.detail) return;
      if (jobData?.id && e.detail.jobId !== jobData.id) return;
      const v = e.detail.value;
      if (v === 'mod' || v === 'cama') setAssmtSource(v);
    };
    window.addEventListener('assmt-source-changed', handler);
    return () => window.removeEventListener('assmt-source-changed', handler);
  }, [jobData?.id]);

  const updateAssmtSource = async (next) => {
    if (next !== 'mod' && next !== 'cama') return;
    setAssmtSource(next);
    // Broadcast to any other mounted panel listening for live source changes.
    if (jobData?.id) {
      try {
        window.dispatchEvent(new CustomEvent('assmt-source-changed', {
          detail: { jobId: jobData.id, value: next }
        }));
      } catch (e) {}
    }
    if (!jobData?.id) return;
    try {
      await supabase
        .from('job_settings')
        .upsert(
          { job_id: jobData.id, setting_key: 'current_assessment_source', setting_value: next },
          { onConflict: 'job_id,setting_key' }
        );
    } catch (e) {
      console.warn('Failed to persist current_assessment_source:', e);
    }
  };

  // Load code configuration on mount
  useEffect(() => {
    const loadCodeConfig = async () => {
      if (!jobData?.id) return;

      try {
        const { data, error} = await supabase
          .from('job_settings')
          .select('setting_key, setting_value')
          .eq('job_id', jobData.id)
          .in('setting_key', ['adjustment_codes_miscellaneous', 'adjustment_codes_land_positive', 'adjustment_codes_land_negative']);

        if (error || !data) return;

        const newConfig = { ...codeConfig };
        data.forEach(setting => {
          const key = setting.setting_key.replace('adjustment_codes_', '');
          try {
            newConfig[key] = setting.setting_value ? JSON.parse(setting.setting_value) : [];
          } catch (e) {
            newConfig[key] = [];
          }
        });
        setCodeConfig(newConfig);
        console.log('✅ Loaded code configuration:', newConfig);
      } catch (error) {
        // Silent error handling - don't interfere with job loading
        console.warn('⚠️ Code config loading error (non-critical):', error.message || error);
      }
    };

    // Wait for property loading to complete before loading settings
    if (!isJobContainerLoading) {
      loadCodeConfig();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobData?.id, isJobContainerLoading]);

  // ==================== SALES CODE NORMALIZATION ====================
  const normalizeSalesCode = useCallback((code) => {
    if (code === null || code === undefined || code === '' || code === '00') return '';
    return String(code).trim();
  }, []);

  // ==================== CME PRICE BRACKETS ====================
  const CME_BRACKETS = [
    { min: 0, max: 99999, label: 'up to $99,999' },
    { min: 100000, max: 199999, label: '$100,000-$199,999' },
    { min: 200000, max: 299999, label: '$200,000-$299,999' },
    { min: 300000, max: 399999, label: '$300,000-$399,999' },
    { min: 400000, max: 499999, label: '$400,000-$499,999' },
    { min: 500000, max: 749999, label: '$500,000-$749,999' },
    { min: 750000, max: 999999, label: '$750,000-$999,999' },
    { min: 1000000, max: 1499999, label: '$1,000,000-$1,499,999' },
    { min: 1500000, max: 1999999, label: '$1,500,000-$1,999,999' },
    { min: 2000000, max: 99999999, label: 'Over $2,000,000' }
  ];

  // ==================== LOAD ADJUSTMENT GRID AND CUSTOM BRACKETS ====================
  const loadManualSales = async () => {
    if (!jobData?.id || vendorType !== 'Microsystems') return;
    try {
      const { data, error } = await supabase
        .from('pool_manual_sales')
        .select('*')
        .eq('job_id', jobData.id)
        .order('sales_date', { ascending: false });
      if (error) throw error;
      setManualSalesData(data || []);
      if (data && data.length > 0) {
        console.log(`✅ Loaded ${data.length} manual sales`);
      }
    } catch (error) {
      console.warn('⚠️ Error loading manual sales:', error.message);
    }
  };

  useEffect(() => {
    if (jobData?.id) {
      loadAdjustmentGrid();
      loadCustomBrackets();
      loadCodeDefinitions();
      loadSavedEvaluations();
      loadSavedResultSets();
      loadBracketMappings();
      loadSavedPoolOverrideSets();
      loadManualSales();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobData?.id]);

  // Load existing set_aside evaluations from database
  const loadSavedEvaluations = async () => {
    try {
      const { data, error } = await supabase
        .from('job_cme_evaluations')
        .select('*')
        .eq('job_id', jobData.id)
        .eq('status', 'set_aside');

      if (error) throw error;

      setSavedEvaluations(data || []);
      // Sync set-aside subject IDs for filter toggle
      const ids = new Set((data || []).map(e => e.subject_property_id));
      setSetAsideSubjectIds(ids);
      if (data && data.length > 0) {
        console.log(`📌 Loaded ${data.length} set-aside evaluations`);
      }
    } catch (error) {
      console.warn('⚠️ Error loading saved evaluations:', error.message);
    }
  };

  // ==================== RESULT SET HELPERS ====================
  // Locale-agnostic timestamp like "5/20 2:14p". Lower-case am/pm, no leading
  // zero on month/day to keep chip names short.
  const formatResultSetTimestamp = (date = new Date()) => {
    const m = date.getMonth() + 1;
    const d = date.getDate();
    let h = date.getHours();
    const min = date.getMinutes();
    const ampm = h >= 12 ? 'p' : 'a';
    h = h % 12;
    if (h === 0) h = 12;
    return `${m}/${d} ${h}:${String(min).padStart(2, '0')}${ampm}`;
  };

  // Smart default name based on cohort scope. `subjectsArr` is the array of
  // subjects that were just evaluated. `totalResidentialCount` (optional) is
  // used to decide whether to call the cohort "Full town".
  const buildDefaultResultSetName = (subjectsArr, totalResidentialCount = 0) => {
    const stamp = formatResultSetTimestamp(new Date());
    const n = subjectsArr?.length || 0;
    if (n === 0) return `${stamp} \u00b7 Empty cohort`;
    if (n === 1) {
      const s = subjectsArr[0] || {};
      const b = s.property_block || '';
      const l = s.property_lot || '';
      const q = (s.property_qualifier || '').trim();
      return `${stamp} \u00b7 Block ${b} Lot ${l}${q ? '/' + q : ''} (1 subject)`;
    }
    const vcsSet = new Set(subjectsArr.map(s => s?.property_vcs).filter(v => v != null && v !== ''));
    const blockSet = new Set(subjectsArr.map(s => s?.property_block).filter(v => v != null && v !== ''));
    if (vcsSet.size === 1) {
      return `${stamp} \u00b7 VCS ${[...vcsSet][0]} (${n} subjects)`;
    }
    if (blockSet.size === 1) {
      return `${stamp} \u00b7 Block ${[...blockSet][0]} (${n} subjects)`;
    }
    if (totalResidentialCount > 0 && n >= Math.floor(totalResidentialCount * 0.95)) {
      return `${stamp} \u00b7 Full town (${n} subjects)`;
    }
    return `${stamp} \u00b7 Mixed cohort (${n} subjects)`;
  };

  // Serialize a results array for job_cme_result_sets.results. Mirrors the
  // payload used by handleSaveResultSet so loaded sets keep full attribute
  // data for the Detailed grid.
  const serializeResultsForSave = (results) => {
    return (results || []).map(r => ({
      subject: { ...r.subject },
      comparables: (r.comparables || []).map(c => ({
        ...c,
        isSubjectSale: c.isSubjectSale || false,
        weight: c.weight || 0,
      })),
      totalFound: r.totalFound,
      totalValid: r.totalValid,
      projectedAssessment: r.projectedAssessment,
      confidenceScore: r.confidenceScore,
      hasSubjectSale: r.hasSubjectSale,
    }));
  };

  // Build the same search_criteria payload handleSaveResultSet writes, so
  // auto-created rows can be re-opened and re-Evaluated without losing the
  // subject-selection chips or comp filters.
  const buildSearchCriteriaPayload = (manualOverride = null) => ({
    ...compFilters,
    subject_selection: {
      manualProperties: manualOverride || manualProperties,
      subjectVCS,
      subjectTypeUse,
    },
  });

  // Find a unique name within this job by appending " (2)", " (3)", ... if
  // the desired name already exists. Optionally ignore a row (used when
  // renaming an existing chip to its own name with case changes).
  const findUniqueResultSetName = async (desiredName, ignoreId = null) => {
    const trimmed = String(desiredName || '').trim();
    if (!trimmed) return trimmed;
    try {
      const { data } = await supabase
        .from('job_cme_result_sets')
        .select('id, name')
        .eq('job_id', jobData.id);
      const existing = new Set(
        (data || [])
          .filter(r => r.id !== ignoreId)
          .map(r => (r.name || '').trim())
      );
      if (!existing.has(trimmed)) return trimmed;
      for (let i = 2; i < 1000; i++) {
        const candidate = `${trimmed} (${i})`;
        if (!existing.has(candidate)) return candidate;
      }
      return `${trimmed} (${Date.now()})`;
    } catch (_) {
      return trimmed;
    }
  };

  // Auto-create a result set row for a fresh Evaluate. Returns the new row's
  // id (or null on failure). Sets activeResultSetId/Name as a side effect so
  // subsequent "Evaluate and update" calls in Detailed update in place.
  const autoCreateResultSet = async (resultsArr, scopeSubjects, totalResidentialCount = 0, manualOverride = null) => {
    if (!jobData?.id || !resultsArr || resultsArr.length === 0) return null;
    try {
      const desired = buildDefaultResultSetName(scopeSubjects || resultsArr.map(r => r.subject), totalResidentialCount);
      const uniqueName = await findUniqueResultSetName(desired);
      const { data: inserted, error: insertError } = await supabase
        .from('job_cme_result_sets')
        .insert({
          job_id: jobData.id,
          name: uniqueName,
          adjustment_bracket: compFilters.adjustmentBracket,
          search_criteria: buildSearchCriteriaPayload(manualOverride),
          results: serializeResultsForSave(resultsArr),
        })
        .select('id, name')
        .single();
      if (insertError) throw insertError;
      if (inserted?.id) {
        setActiveResultSetId(inserted.id);
        setActiveResultSetName(inserted.name);
        await loadSavedResultSets();
        return inserted.id;
      }
      return null;
    } catch (err) {
      console.error('Auto-create result set failed:', err);
      return null;
    }
  };

  // Rename a saved result set in place. Silently dedupes against other rows
  // in the same job. Reloads the list on success.
  const handleRenameResultSet = async (setId, newName) => {
    const trimmed = String(newName || '').trim();
    if (!trimmed || !setId) return false;
    try {
      const uniqueName = await findUniqueResultSetName(trimmed, setId);
      const { error } = await supabase
        .from('job_cme_result_sets')
        .update({ name: uniqueName })
        .eq('id', setId);
      if (error) throw error;
      // If renaming the active set, keep the active name in sync.
      if (setId === activeResultSetId) {
        setActiveResultSetName(uniqueName);
      }
      await loadSavedResultSets();
      return true;
    } catch (err) {
      console.error('Rename result set failed:', err);
      alert(`Failed to rename: ${err.message}`);
      return false;
    }
  };

  // Load saved result sets from database
  const loadSavedResultSets = async () => {
    try {
      const { data, error } = await supabase
        .from('job_cme_result_sets')
        .select('id, name, adjustment_bracket, created_at, results')
        .eq('job_id', jobData.id)
        .is('archived_at', null)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setSavedResultSets(data || []);
    } catch (error) {
      console.warn('⚠️ Error loading saved result sets:', error.message);
    }
  };

  // Save current result set with a user-provided name
  const handleSaveResultSet = async () => {
    if (!evaluationResults || evaluationResults.length === 0) return;

    const name = window.prompt('Enter a name for this result set:');
    if (!name || !name.trim()) return;

    try {
      // Check if a result set with this name already exists
      const { data: existing, error: checkError } = await supabase
        .from('job_cme_result_sets')
        .select('id')
        .eq('job_id', jobData.id)
        .eq('name', name.trim())
        .single();

      let shouldOverwrite = false;
      let existingId = null;

      if (existing) {
        // Result set already exists - ask for overwrite confirmation
        existingId = existing.id;
        shouldOverwrite = window.confirm(
          `Result set "${name.trim()}" already exists. Do you want to overwrite it?`
        );
        if (!shouldOverwrite) return; // User cancelled
      }

      // Serialize results for storage - preserve all property fields so loaded results
      // can be displayed in DetailedAppraisalGrid with full attribute data (VCS, year built,
      // bathrooms, building class, style, conditions, lot size, etc.)
      const serializedResults = evaluationResults.map(r => ({
        subject: { ...r.subject },
        comparables: r.comparables.map(c => ({
          ...c,
          isSubjectSale: c.isSubjectSale || false,
          weight: c.weight || 0,
        })),
        totalFound: r.totalFound,
        totalValid: r.totalValid,
        projectedAssessment: r.projectedAssessment,
        confidenceScore: r.confidenceScore,
        hasSubjectSale: r.hasSubjectSale,
      }));

      // Bundle subject-selection chips into search_criteria so a reload
      // restores "Which properties do you want to evaluate?" — without these,
      // re-running Evaluate after a reload silently falls back to whole-town.
      const searchCriteriaPayload = {
        ...compFilters,
        subject_selection: {
          manualProperties,
          subjectVCS,
          subjectTypeUse,
        },
      };

      let error;
      let savedId = existingId;
      if (shouldOverwrite && existingId) {
        // Update existing result set
        const { error: updateError } = await supabase
          .from('job_cme_result_sets')
          .update({
            adjustment_bracket: compFilters.adjustmentBracket,
            search_criteria: searchCriteriaPayload,
            results: serializedResults,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingId);
        error = updateError;
      } else {
        // Insert new result set
        const { data: inserted, error: insertError } = await supabase
          .from('job_cme_result_sets')
          .insert({
            job_id: jobData.id,
            name: name.trim(),
            adjustment_bracket: compFilters.adjustmentBracket,
            search_criteria: searchCriteriaPayload,
            results: serializedResults,
          })
          .select('id')
          .single();
        error = insertError;
        if (inserted?.id) savedId = inserted.id;
      }

      if (error) throw error;

      // Mark this set as the active one so subsequent "Evaluate and update"
      // calls in Detailed write back here automatically.
      if (savedId) {
        setActiveResultSetId(savedId);
        setActiveResultSetName(name.trim());
      }

      alert(`Result set "${name.trim()}" ${shouldOverwrite ? 'updated' : 'saved'} successfully!`);
      await loadSavedResultSets();
    } catch (error) {
      console.error('Error saving result set:', error);
      alert(`Failed to save result set: ${error.message}`);
    }
  };

  // Load a saved result set by ID
  const handleLoadResultSet = async (setId) => {
    if (!setId) return;

    try {
      const { data, error } = await supabase
        .from('job_cme_result_sets')
        .select('*')
        .eq('id', setId)
        .single();

      if (error) throw error;

      // Restore results
      setEvaluationResults(data.results);

      // Track this as the active set so Detailed → Evaluate and update
      // writes back to the same row without a tab switch.
      setActiveResultSetId(data.id);
      setActiveResultSetName(data.name);

      // Pre-select all non-set-aside rows for set-aside checkbox
      const allIds = new Set(
        (data.results || [])
          .filter(r => !setAsideSubjectIds.has(r.subject.id))
          .map(r => r.subject.id)
      );
      setSelectedForSetAside(allIds);

      // Restore search criteria (filters) and the subject-selection chips.
      // Without restoring manualProperties / subjectVCS / subjectTypeUse, a
      // re-run of Evaluate after a reload silently widened to the whole town.
      const savedCriteria = data.search_criteria || null;
      // Fallback: legacy rows saved before subject_selection was bundled
      // don't have chips. Reconstruct manualProperties from the saved
      // result subjects so re-running Evaluate stays scoped to the same
      // properties instead of silently widening to the whole town.
      const reconstructedManual = Array.from(new Set(
        (data.results || [])
          .map(r => {
            const s = r?.subject || {};
            const block = String(s.property_block || '').trim();
            const lot = String(s.property_lot || '').trim();
            const qual = String(s.property_qualifier || '').trim();
            if (!block || !lot) return null;
            return qual ? `${block}-${lot}-${qual}` : `${block}-${lot}-`;
          })
          .filter(Boolean)
      ));
      if (savedCriteria && typeof savedCriteria === 'object') {
        const { subject_selection, ...savedCompFilters } = savedCriteria;
        setCompFilters(prev => ({
          ...prev,
          ...savedCompFilters,
          adjustmentBracket:
            data.adjustment_bracket ?? savedCompFilters.adjustmentBracket ?? prev.adjustmentBracket,
          autoAdjustment:
            (data.adjustment_bracket ?? savedCompFilters.adjustmentBracket) === 'auto',
        }));
        const sel = (subject_selection && typeof subject_selection === 'object') ? subject_selection : {};
        const savedManual = Array.isArray(sel.manualProperties) ? sel.manualProperties : [];
        setManualProperties(savedManual.length > 0 ? savedManual : reconstructedManual);
        if (Array.isArray(sel.subjectVCS)) {
          setSubjectVCS(sel.subjectVCS);
        }
        if (Array.isArray(sel.subjectTypeUse)) {
          setSubjectTypeUse(sel.subjectTypeUse);
        }
      } else {
        if (data.adjustment_bracket) {
          setCompFilters(prev => ({
            ...prev,
            adjustmentBracket: data.adjustment_bracket,
            autoAdjustment: data.adjustment_bracket === 'auto',
          }));
        }
        if (reconstructedManual.length > 0) {
          setManualProperties(reconstructedManual);
        }
      }

      // Scroll to results
      requestAnimationFrame(() => {
        if (resultsRef.current) {
          resultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    } catch (error) {
      console.error('Error loading result set:', error);
      alert(`Failed to load result set: ${error.message}`);
    }
  };

  // Delete a saved result set
  const handleDeleteResultSet = async (setId, setName) => {
    if (!window.confirm(`Delete saved result set "${setName}"?`)) return;

    try {
      const { error } = await supabase
        .from('job_cme_result_sets')
        .delete()
        .eq('id', setId);

      if (error) throw error;
      await loadSavedResultSets();
    } catch (error) {
      console.error('Error deleting result set:', error);
      alert(`Failed to delete: ${error.message}`);
    }
  };

  const loadBracketMappings = async () => {
    try {
      const { data, error } = await supabase
        .from('job_cme_bracket_mappings')
        .select('*')
        .eq('job_id', jobData.id)
        .order('sort_order');
      if (error) throw error;
      setBracketMappings(data || []);
    } catch (error) {
      console.warn('Bracket mappings loading error:', error.message);
    }
  };

  // ==================== SALES POOL OVERRIDE SETS ====================
  const loadSavedPoolOverrideSets = async () => {
    try {
      const { data, error } = await supabase
        .from('job_sales_pool_overrides')
        .select('id, name, overrides, created_at')
        .eq('job_id', jobData.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setSavedPoolOverrideSets(data || []);
    } catch (error) {
      console.warn('⚠️ Error loading saved pool override sets:', error.message);
    }
  };

  // Save current pool overrides with a user-provided name
  const handleSavePoolOverrideSet = async () => {
    if (Object.keys(salesPoolOverrides).length === 0) {
      alert('No overrides to save. Mark some sales as included/excluded first.');
      return;
    }

    const name = window.prompt('Enter a name for this pool override set:');
    if (!name || !name.trim()) return;

    try {
      const { error } = await supabase
        .from('job_sales_pool_overrides')
        .insert({
          job_id: jobData.id,
          name: name.trim(),
          overrides: salesPoolOverrides
        });

      if (error) throw error;

      alert(`Pool override set "${name.trim()}" saved successfully!`);
      await loadSavedPoolOverrideSets();
    } catch (error) {
      console.error('Error saving pool override set:', error);
      alert(`Failed to save: ${error.message}`);
    }
  };

  // Load a saved pool override set
  const handleLoadPoolOverrideSet = async (setId) => {
    if (!setId) return;

    try {
      const { data, error } = await supabase
        .from('job_sales_pool_overrides')
        .select('overrides')
        .eq('id', setId)
        .single();

      if (error) throw error;

      setSalesPoolOverrides(data.overrides || {});
      console.log('✅ Loaded pool override set');
    } catch (error) {
      console.error('Error loading pool override set:', error);
      alert(`Failed to load: ${error.message}`);
    }
  };

  // Delete a saved pool override set
  const handleDeletePoolOverrideSet = async (setId, setName) => {
    if (!window.confirm(`Delete saved pool override set "${setName}"?`)) return;

    try {
      const { error } = await supabase
        .from('job_sales_pool_overrides')
        .delete()
        .eq('id', setId);

      if (error) throw error;
      await loadSavedPoolOverrideSets();
    } catch (error) {
      console.error('Error deleting pool override set:', error);
      alert(`Failed to delete: ${error.message}`);
    }
  };

  // Look up bracket mapping for a property (returns { bracket } or null)
  const getBracketMapping = (property) => {
    if (!bracketMappings || bracketMappings.length === 0) return null;
    const propVCS = property.property_vcs || '';
    const propTypeUse = property.asset_type_use || '';
    for (const mapping of bracketMappings) {
      const vcsMatch = !mapping.vcs_codes || mapping.vcs_codes.length === 0 || mapping.vcs_codes.includes(propVCS);
      const tuMatch = !mapping.type_use_codes || mapping.type_use_codes.length === 0 || mapping.type_use_codes.includes(propTypeUse);
      if (vcsMatch && tuMatch) {
        return { bracket: mapping.bracket_value };
      }
    }
    return null;
  };

  const loadAdjustmentGrid = async () => {
    try {
      const { data, error } = await supabase
        .from('job_adjustment_grid')
        .select('*')
        .eq('job_id', jobData.id)
        .order('sort_order');

      if (error) throw error;

      console.log(`🔄 Loaded adjustment grid: ${data?.length || 0} entries`);
      if (data && data.length > 0) {
        console.log(`📋 Sample entry:`, data[0]);
      } else {
        console.warn(`⚠️  No adjustment data found in database for job ${jobData.id}`);
        console.warn(`   Have you saved adjustments in the Adjustments tab?`);
      }

      setAdjustmentGrid(data || []);
    } catch (error) {
      console.error('❌ Error loading adjustment grid:', error);
    }
  };

  const loadCustomBrackets = async () => {
    try {
      const { data, error } = await supabase
        .from('job_custom_brackets')
        .select('*')
        .eq('job_id', jobData.id)
        .order('sort_order');

      if (error) throw error;
      setCustomBrackets(data || []);
    } catch (error) {
      console.error('Error loading custom brackets:', error);
    }
  };

  const loadCodeDefinitions = async () => {
    try {
      const rawData = await getRawDataForJob(jobData.id);
      if (rawData?.codeDefinitions || rawData?.parsed_code_definitions) {
        const codes = rawData.codeDefinitions || rawData.parsed_code_definitions;
        setCodeDefinitions(codes);
        console.log('✅ Loaded code definitions:', {
          totalCodes: codes.summary?.total_codes,
          parsedAt: codes.summary?.parsed_at,
          parsingMethod: codes.summary?.parsing_method,
          storyHeightCodes: codes.field_codes?.['510'] ? Object.keys(codes.field_codes['510']) : 'N/A'
        });
      } else {
        console.warn('⚠️ No code definitions found for job');
      }
    } catch (error) {
      console.error('❌ Error loading code definitions:', error);
    }
  };

  // Reload adjustment grid and code definitions when switching tabs (in case they were updated)
  useEffect(() => {
    if ((activeSubTab === 'search' || activeSubTab === 'detailed') && jobData?.id) {
      console.log(`🔄 Switched to ${activeSubTab} tab - reloading adjustment grid and code definitions...`);
      loadAdjustmentGrid();
      loadCustomBrackets();
      loadCodeDefinitions();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubTab, jobData?.id]);

  // ==================== EXTRACT UNIQUE VALUES ====================
  const uniqueVCS = useMemo(() => {
    const vcsSet = new Set();
    properties.forEach(p => {
      if (p.property_vcs) vcsSet.add(p.property_vcs);
    });
    return Array.from(vcsSet).sort();
  }, [properties]);

  const uniqueTypeUse = useMemo(() => {
    const typeSet = new Set();
    properties.forEach(p => {
      if (p.asset_type_use) typeSet.add(p.asset_type_use);
    });
    return Array.from(typeSet).sort();
  }, [properties]);

  const uniqueSalesCodes = useMemo(() => {
    const codeSet = new Set();
    properties.forEach(p => {
      if (p.sales_nu) codeSet.add(p.sales_nu);
    });
    return Array.from(codeSet).sort();
  }, [properties]);

  const uniqueNeighborhood = useMemo(() => {
    // Assuming neighborhood data exists
    const nbSet = new Set();
    properties.forEach(p => {
      if (p.asset_neighborhood) nbSet.add(p.asset_neighborhood);
    });
    return Array.from(nbSet).sort();
  }, [properties]);

  const uniqueZone = useMemo(() => {
    const zoneSet = new Set();
    properties.forEach(p => {
      if (p.asset_zoning) zoneSet.add(p.asset_zoning);
    });
    return Array.from(zoneSet).sort();
  }, [properties]);

  const uniqueBuildingClass = useMemo(() => {
    const classSet = new Set();
    properties.forEach(p => {
      if (p.asset_building_class) classSet.add(p.asset_building_class);
    });
    return Array.from(classSet).sort();
  }, [properties]);

  const uniqueStyle = useMemo(() => {
    const styleSet = new Set();
    properties.forEach(p => {
      if (p.asset_design_style) styleSet.add(p.asset_design_style);
    });
    return Array.from(styleSet).sort();
  }, [properties]);

  const uniqueModel = useMemo(() => {
    const modelSet = new Set();
    properties.forEach(p => {
      if (p.asset_model) modelSet.add(p.asset_model);
    });
    return Array.from(modelSet).sort();
  }, [properties]);
  const hasModels = uniqueModel.length > 0;

  const miscDescriptions = useMemo(
    () => buildMiscDescriptions(codeDefinitions || jobData?.parsed_code_definitions, vendorType),
    [codeDefinitions, jobData?.parsed_code_definitions, vendorType]
  );
  const uniqueMisc = useMemo(() => {
    const set = new Set();
    properties.forEach(p => getMiscCodes(p, vendorType).forEach(c => set.add(c)));
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [properties, vendorType]);
  const hasMisc = uniqueMisc.length > 0;
  const miscLabel = (c) => miscCodeLabel(c, miscDescriptions);

  const uniqueStoryHeight = useMemo(() => {
    const storySet = new Set();
    properties.forEach(p => {
      if (p.asset_story_height) storySet.add(p.asset_story_height);
    });
    return Array.from(storySet).sort();
  }, [properties]);

  const uniqueView = useMemo(() => {
    const viewSet = new Set();
    properties.forEach(p => {
      if (p.asset_view) viewSet.add(p.asset_view);
    });
    return Array.from(viewSet).sort();
  }, [properties]);

  // Code description lookup maps (code -> human-readable definition from job's code table)
  const codeDescriptions = useMemo(() => {
    const parsedCodes = codeDefinitions || jobData?.parsed_code_definitions;
    if (!parsedCodes) return { typeUse: {}, style: {}, view: {}, storyHeight: {} };
    const typeUse = {}, style = {}, view = {}, storyHeight = {};
    properties.forEach(p => {
      if (p.asset_type_use && !typeUse[p.asset_type_use]) {
        typeUse[p.asset_type_use] = interpretCodes.getTypeName?.({ asset_type_use: p.asset_type_use }, parsedCodes, vendorType) || '';
      }
      if (p.asset_design_style && !style[p.asset_design_style]) {
        style[p.asset_design_style] = interpretCodes.getDesignName?.({ asset_design_style: p.asset_design_style }, parsedCodes, vendorType) || '';
      }
      if (p.asset_view && !view[p.asset_view]) {
        view[p.asset_view] = interpretCodes.getViewName?.({ asset_view: p.asset_view }, parsedCodes, vendorType) || '';
      }
      if (p.asset_story_height && !storyHeight[p.asset_story_height]) {
        storyHeight[p.asset_story_height] = interpretCodes.getStoryHeightName?.({ asset_story_height: p.asset_story_height }, parsedCodes, vendorType) || '';
      }
    });
    return { typeUse, style, view, storyHeight };
  }, [properties, codeDefinitions, jobData?.parsed_code_definitions, vendorType]);

  // Helper to format code with definition
  const getCodeLabel = useCallback((type, code) => {
    if (!code) return '';
    const desc = codeDescriptions[type]?.[code];
    return desc && desc !== code ? `${code} - ${desc}` : code;
  }, [codeDescriptions]);


  // ==================== SALES POOL (ALL CANDIDATE SALES) ====================
  // Get all properties that have sales data (before date/code filtering)
  const allSalesCandidates = useMemo(() => {
    // Build a map of manual sales for quick lookup (Microsystems only)
    const manualSalesMap = {};
    if (vendorType === 'Microsystems' && manualSalesData.length > 0) {
      manualSalesData.forEach(manual => {
        const baseKey = `${manual.property_block || ''}-${manual.property_lot || ''}-${manual.property_qualifier || ''}`;
        manualSalesMap[baseKey] = manual;
      });
    }

    // Dedupe to main card per parcel. We used to keep "first seen", which
    // depended on load order and could silently land on an additional card —
    // throwing off SFLA, $/SF, and the size-range filter. _isMainCard is
    // stamped by JobContainer's derivation pass; fall back to a heuristic on
    // the (very brief) initial paint where the marker hasn't landed yet.
    const seen = new Set();
    let candidates = properties
      .map(p => {
        // FIRST: Apply manual sales override (Microsystems) BEFORE any junk-sale checks
        const baseKey = `${p.property_block || ''}-${p.property_lot || ''}-${p.property_qualifier || ''}`;
        const manualSale = manualSalesMap[baseKey];
        if (manualSale) {
          return {
            ...p,
            sales_price: manualSale.sales_price,
            sales_date: manualSale.sales_date,
            sales_nu: manualSale.sales_nu || null,
            sales_book: manualSale.sales_book,
            sales_page: manualSale.sales_page,
            _isManualSale: true,
          };
        }

        // BRT masked sales are promoted into property_records at unmask time,
        // so the recovered prior is already this parcel's sale — the pool needs
        // no substitution, just the marker for display.
        if (p.sales_override === true && p.sales_override_meta?.promoted_from === 'masked_scan') {
          return { ...p, _isUnmasked: true };
        }
        return p;
      })
      .filter(p => {
      if (!p.sales_date) return false;
      const isMain = p._isMainCard !== undefined
        ? p._isMainCard
        : (() => {
            const card = (p.property_addl_card || '').toString().trim();
            const n = parseInt(card, 10);
            return n === 1 || card === '' || Number.isNaN(n) || card.toUpperCase() === 'M';
          })();
      if (!isMain) return false;
      const baseKey = `${p.property_block || ''}-${p.property_lot || ''}-${p.property_qualifier || ''}`;
      if (seen.has(baseKey)) return false;
      seen.add(baseKey);

      if (!p.sales_price || p.sales_price <= 100) return false;
      // Building class must be > 10 (exclude null, empty, whitespace, zero, <=10)
      const bc = parseInt(p.asset_building_class) || 0;
      if (bc <= 10) return false;
      return true;
    });

    // For Microsystems, add orphan manual sales (ones with no matching property record) as synthetic entries
    if (vendorType === 'Microsystems' && manualSalesData.length > 0) {
      manualSalesData.forEach(manual => {
        const baseKey = `${manual.property_block || ''}-${manual.property_lot || ''}-${manual.property_qualifier || ''}`;
        if (!seen.has(baseKey)) {
          candidates.push({
            property_block: manual.property_block,
            property_lot: manual.property_lot,
            property_qualifier: manual.property_qualifier || '',
            property_composite_key: `${manual.property_block}-${manual.property_lot}-${manual.property_qualifier || ''}`,
            sales_date: manual.sales_date,
            sales_price: manual.sales_price,
            sales_nu: manual.sales_nu || '00',
            sales_book: manual.sales_book,
            sales_page: manual.sales_page,
            _isManualSale: true,
            _isMainCard: true,
            asset_building_class: 100, // dummy value to pass filter
          });
          seen.add(baseKey);
        }
      });
    }

    return candidates;
  }, [properties, vendorType, manualSalesData]);

  // Compute which sales are included in the pool based on filters + overrides
  const salesPoolEntries = useMemo(() => {
    return allSalesCandidates.map(p => {
      const key = p.property_composite_key || `${p.property_block}-${p.property_lot}`;
      const saleDate = p.sales_date;
      const nuCode = String(p.sales_nu || '0').trim();

      // Check date range
      const inDateRange = (!compFilters.salesDateStart || saleDate >= compFilters.salesDateStart) &&
                          (!compFilters.salesDateEnd || saleDate <= compFilters.salesDateEnd);

      // Check sales code
      const codeMatch = compFilters.salesCodes.length === 0 ||
                        compFilters.salesCodes.some(fc => normalizeSalesCode(fc) === normalizeSalesCode(nuCode));

      // Auto-included if passes date + code filters
      const autoIncluded = inDateRange && codeMatch;

      // Check for manual override
      const override = salesPoolOverrides[key]; // true = force include, false = force exclude, undefined = auto

      const included = override === true ? true : override === false ? false : autoIncluded;

      // Detect farm/package sales using centralized _pkg (computed once in JobContainer)
      const packageData = p._pkg;
      const isFarm = packageData?.is_farm_package || p.property_m4_class === '3A';
      const isPackage = !!packageData;

      return {
        ...p,
        _poolKey: key,
        _autoIncluded: autoIncluded,
        _override: override,
        _included: included,
        _inDateRange: inDateRange,
        _codeMatch: codeMatch,
        _isFarm: isFarm,
        _isPackage: isPackage,
        _packageData: packageData,
      };
    });
  }, [allSalesCandidates, compFilters.salesDateStart, compFilters.salesDateEnd, compFilters.salesCodes, salesPoolOverrides, normalizeSalesCode]);

  const includedSalesCount = useMemo(() => salesPoolEntries.filter(e => e._included).length, [salesPoolEntries]);

  // Unique values from pool candidates for filter dropdowns
  const poolUniqueVCS = useMemo(() => [...new Set(allSalesCandidates.map(p => p.property_vcs).filter(Boolean))].sort(), [allSalesCandidates]);
  const poolUniqueTypes = useMemo(() => [...new Set(allSalesCandidates.map(p => p.asset_type_use).filter(Boolean))].sort(), [allSalesCandidates]);
  const poolUniqueStyles = useMemo(() => [...new Set(allSalesCandidates.map(p => p.asset_design_style).filter(Boolean))].sort(), [allSalesCandidates]);
  const poolUniqueViews = useMemo(() => [...new Set(allSalesCandidates.map(p => p.asset_view).filter(Boolean))].sort(), [allSalesCandidates]);
  const poolUniqueModels = useMemo(() => [...new Set(allSalesCandidates.map(p => p.asset_model).filter(Boolean))].sort(), [allSalesCandidates]);
  const poolUniqueMisc = useMemo(() => [...new Set(allSalesCandidates.flatMap(p => getMiscCodes(p, vendorType)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [allSalesCandidates, vendorType]);

  // Beds/baths for the comp browser have to agree with the Detailed report, which reads
  // card-aggregated values via aggregatePropertyData. The pool dedupes to the main card, so
  // reading the row directly would under-report any multi-card parcel. Indexed by base key
  // once here because doing the aggregation per row would rescan `properties` for every sale.
  //
  // Baths come from total_baths_calculated, the only bath field that exists on
  // property_records. Both vendors already resolve fractional baths into it at import:
  // BRT as BATHTOT - PLUMBING2FIX + (PLUMBING2FIX * 0.5), Microsystems as
  // 4-fixture + 3-fixture + (2-fixture * 0.5). That's why a 3-room count shows as 2.5.
  const compBrowserBedBath = useMemo(() => {
    const cardMode = marketLandData?.additional_card_handling_config?.mode === 'separate' ? 'separate' : 'combine';
    const norm = (v) => String(v == null ? '' : v).trim().toUpperCase();
    // Mirrors getPropertyCards: Q-prefixed qualifiers group with the unqualified parcel so
    // farm cards (7/4 and 7/4/QFARM) land in the same bucket.
    const baseKeyOf = (p) => {
      const qual = norm(p.property_qualifier);
      return `${norm(p.property_block)}|${norm(p.property_lot)}|${qual.startsWith('Q') ? '' : qual}`;
    };
    const isMain = (p) => {
      if (p._isMainCard !== undefined) return p._isMainCard;
      const card = (p.property_addl_card || '').toString().trim();
      const n = parseInt(card, 10);
      return n === 1 || card === '' || Number.isNaN(n) || card.toUpperCase() === 'M';
    };
    const map = new Map();
    (properties || []).forEach(p => {
      const k = baseKeyOf(p);
      let entry = map.get(k);
      if (!entry) {
        entry = { beds: 0, baths: 0 };
        map.set(k, entry);
      }
      const beds = parseFloat(p.asset_bedrooms) || 0;
      const baths = parseFloat(p.total_baths_calculated) || 0;
      if (cardMode === 'separate') {
        if (isMain(p)) {
          entry.beds = beds;
          entry.baths = baths;
        }
      } else {
        entry.beds += beds;
        entry.baths += baths;
      }
    });
    return { map, baseKeyOf };
  }, [properties, marketLandData]);

  const poolUniqueBeds = useMemo(() => {
    const set = new Set();
    allSalesCandidates.forEach(p => {
      const entry = compBrowserBedBath.map.get(compBrowserBedBath.baseKeyOf(p));
      if (entry && entry.beds > 0) set.add(entry.beds);
    });
    return [...set].sort((a, b) => a - b);
  }, [allSalesCandidates, compBrowserBedBath]);

  // Keeps the top scrollbar's spacer the same width as the table so the two thumbs
  // travel together. Observing the table (not the container) is what catches column
  // width changes as rows are filtered.
  useEffect(() => {
    if (!compBrowserOpen) return undefined;
    const table = compBrowserTableRef.current;
    if (!table || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => setCompBrowserScrollWidth(table.scrollWidth || 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, [compBrowserOpen]);

  // ==================== SALES POOL ANALYTICS ====================
  const includedPoolSales = useMemo(() => salesPoolEntries.filter(e => e._included), [salesPoolEntries]);

  const poolVcsAnalytics = useMemo(() => {
    const groups = {};
    const totals = { count: 0, totalPrice: 0, sflaSum: 0, yearBuiltSum: 0, yearBuiltCount: 0 };

    includedPoolSales.forEach(p => {
      const vcs = p.property_vcs || 'Unknown';
      if (!groups[vcs]) groups[vcs] = { count: 0, totalPrice: 0, sflaSum: 0, yearBuiltSum: 0, yearBuiltCount: 0 };
      groups[vcs].count++;
      if (p.sales_price) { groups[vcs].totalPrice += p.sales_price; totals.totalPrice += p.sales_price; }
      const adjSflaVcs = getAdjustedSFLA(p) || 0;
      if (adjSflaVcs) { groups[vcs].sflaSum += adjSflaVcs; totals.sflaSum += adjSflaVcs; }
      if (p.asset_year_built) { groups[vcs].yearBuiltSum += p.asset_year_built; groups[vcs].yearBuiltCount++; totals.yearBuiltSum += p.asset_year_built; totals.yearBuiltCount++; }
      totals.count++;
    });

    const rows = Object.entries(groups).map(([vcs, d]) => ({
      vcs, count: d.count,
      avgPrice: d.count > 0 ? d.totalPrice / d.count : 0,
      avgPPSF: d.sflaSum > 0 ? d.totalPrice / d.sflaSum : 0,
      avgSFLA: d.count > 0 ? Math.round(d.sflaSum / d.count) : 0,
      avgYearBuilt: d.yearBuiltCount > 0 ? Math.round(d.yearBuiltSum / d.yearBuiltCount) : 0,
    })).sort((a, b) => a.vcs.localeCompare(b.vcs));

    const summary = {
      vcs: 'OVERALL', count: totals.count,
      avgPrice: totals.count > 0 ? totals.totalPrice / totals.count : 0,
      avgPPSF: totals.sflaSum > 0 ? totals.totalPrice / totals.sflaSum : 0,
      avgSFLA: totals.count > 0 ? Math.round(totals.sflaSum / totals.count) : 0,
      avgYearBuilt: totals.yearBuiltCount > 0 ? Math.round(totals.yearBuiltSum / totals.yearBuiltCount) : 0,
    };
    return { rows, summary };
  }, [includedPoolSales]);

  const poolStyleAnalytics = useMemo(() => {
    const groups = {};
    const totals = { count: 0, totalPrice: 0, sflaSum: 0 };
    includedPoolSales.forEach(p => {
      const style = p.asset_design_style || 'Unknown';
      if (!groups[style]) groups[style] = { count: 0, totalPrice: 0, sflaSum: 0 };
      groups[style].count++;
      if (p.sales_price) { groups[style].totalPrice += p.sales_price; totals.totalPrice += p.sales_price; }
      const adjSflaStyle = getAdjustedSFLA(p) || 0;
      if (adjSflaStyle) { groups[style].sflaSum += adjSflaStyle; totals.sflaSum += adjSflaStyle; }
      totals.count++;
    });
    const parsedCodes = jobData?.parsed_code_definitions;
    const rows = Object.entries(groups).map(([style, d]) => ({
      style,
      styleName: interpretCodes.getDesignName?.({ asset_design_style: style }, parsedCodes, vendorType) || style,
      count: d.count,
      avgPrice: d.count > 0 ? d.totalPrice / d.count : 0,
      avgPPSF: d.sflaSum > 0 ? d.totalPrice / d.sflaSum : 0,
    })).sort((a, b) => b.count - a.count);
    const summary = { styleName: 'OVERALL', count: totals.count, avgPrice: totals.count > 0 ? totals.totalPrice / totals.count : 0, avgPPSF: totals.sflaSum > 0 ? totals.totalPrice / totals.sflaSum : 0 };
    return { rows, summary };
  }, [includedPoolSales, jobData?.parsed_code_definitions, vendorType]);

  const poolTypeUseAnalytics = useMemo(() => {
    const groups = {};
    const totals = { count: 0, totalPrice: 0, sflaSum: 0 };
    includedPoolSales.forEach(p => {
      const type = p.asset_type_use || 'Unknown';
      if (!groups[type]) groups[type] = { count: 0, totalPrice: 0, sflaSum: 0 };
      groups[type].count++;
      if (p.sales_price) { groups[type].totalPrice += p.sales_price; totals.totalPrice += p.sales_price; }
      const adjSflaType = getAdjustedSFLA(p) || 0;
      if (adjSflaType) { groups[type].sflaSum += adjSflaType; totals.sflaSum += adjSflaType; }
      totals.count++;
    });
    const parsedCodes = jobData?.parsed_code_definitions;
    const rows = Object.entries(groups).map(([type, d]) => ({
      type,
      typeName: interpretCodes.getTypeName?.({ asset_type_use: type }, parsedCodes, vendorType) || type,
      count: d.count,
      avgPrice: d.count > 0 ? d.totalPrice / d.count : 0,
      avgPPSF: d.sflaSum > 0 ? d.totalPrice / d.sflaSum : 0,
    })).sort((a, b) => b.count - a.count);
    const summary = { typeName: 'OVERALL', count: totals.count, avgPrice: totals.count > 0 ? totals.totalPrice / totals.count : 0, avgPPSF: totals.sflaSum > 0 ? totals.totalPrice / totals.sflaSum : 0 };
    return { rows, summary };
  }, [includedPoolSales, jobData?.parsed_code_definitions, vendorType]);

  const poolViewAnalytics = useMemo(() => {
    const groups = {};
    const totals = { count: 0, totalPrice: 0, sflaSum: 0 };
    includedPoolSales.forEach(p => {
      const view = p.asset_view || 'Unknown';
      if (!groups[view]) groups[view] = { count: 0, totalPrice: 0, sflaSum: 0 };
      groups[view].count++;
      if (p.sales_price) { groups[view].totalPrice += p.sales_price; totals.totalPrice += p.sales_price; }
      const adjSflaView = getAdjustedSFLA(p) || 0;
      if (adjSflaView) { groups[view].sflaSum += adjSflaView; totals.sflaSum += adjSflaView; }
      totals.count++;
    });
    const parsedCodes = jobData?.parsed_code_definitions;
    const rows = Object.entries(groups).map(([view, d]) => ({
      view,
      viewName: interpretCodes.getViewName?.({ asset_view: view }, parsedCodes, vendorType) || view,
      count: d.count,
      avgPrice: d.count > 0 ? d.totalPrice / d.count : 0,
      avgPPSF: d.sflaSum > 0 ? d.totalPrice / d.sflaSum : 0,
    })).sort((a, b) => b.count - a.count);
    const summary = { viewName: 'OVERALL', count: totals.count, avgPrice: totals.count > 0 ? totals.totalPrice / totals.count : 0, avgPPSF: totals.sflaSum > 0 ? totals.totalPrice / totals.sflaSum : 0 };
    return { rows, summary };
  }, [includedPoolSales, jobData?.parsed_code_definitions, vendorType]);

  // ==================== HANDLE CHIP TOGGLES ====================
  const toggleChip = (array, setter) => (value) => {
    if (array.includes(value)) {
      setter(array.filter(v => v !== value));
    } else {
      setter([...array, value]);
    }
  };

  const toggleCompFilterChip = (field) => (value) => {
    if (compFilters[field].includes(value)) {
      setCompFilters(prev => ({
        ...prev,
        [field]: prev[field].filter(v => v !== value)
      }));
    } else {
      setCompFilters(prev => ({
        ...prev,
        [field]: [...prev[field], value]
      }));
    }
  };

  // ==================== MANUAL PROPERTY ENTRY ====================
  const handleAddManualProperty = () => {
    if (!manualBlockLot.block || !manualBlockLot.lot) {
      alert('Please enter both Block and Lot');
      return;
    }

    const compositeKey = `${manualBlockLot.block}-${manualBlockLot.lot}${manualBlockLot.qualifier ? `-${manualBlockLot.qualifier}` : ''}`;
    
    if (manualProperties.includes(compositeKey)) {
      alert('This property is already added');
      return;
    }

    setManualProperties(prev => [...prev, compositeKey]);
    setManualBlockLot({ block: '', lot: '', qualifier: '' });
    setShowManualEntryModal(false);
  };

  const handleImportExcel = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xls,.csv';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      try {
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data);
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const jsonData = XLSX.utils.sheet_to_json(worksheet);

        // Assuming columns: Block, Lot, Qualifier
        const imported = jsonData.map(row => {
          const block = row.Block || row.block || '';
          const lot = row.Lot || row.lot || '';
          const qualifier = row.Qualifier || row.qualifier || row.Qual || '';
          return `${block}-${lot}-${qualifier}`.trim();
        }).filter(key => key && key !== '--');

        setManualProperties(prev => {
          const combined = [...new Set([...prev, ...imported])];
          return combined;
        });

        alert(`Imported ${imported.length} properties`);
      } catch (error) {
        console.error('Error importing Excel:', error);
        alert('Failed to import Excel file');
      }
    };
    input.click();
  };

  // ==================== SET ASIDE SUCCESSFUL ====================
  const handleSetAsideSuccessful = async () => {
    if (!evaluationResults) return;

    // Only set aside results that are checked AND not already set aside
    const successful = evaluationResults.filter(r =>
      selectedForSetAside.has(r.subject.id) &&
      r.comparables.length >= minCompsForSuccess &&
      !setAsideSubjectIds.has(r.subject.id)
    );

    if (successful.length === 0) {
      const checkedCount = evaluationResults.filter(r => selectedForSetAside.has(r.subject.id) && !setAsideSubjectIds.has(r.subject.id)).length;
      const belowThreshold = evaluationResults.filter(r => selectedForSetAside.has(r.subject.id) && !setAsideSubjectIds.has(r.subject.id) && r.comparables.length < minCompsForSuccess).length;
      if (belowThreshold > 0) {
        alert(`${belowThreshold} checked propert${belowThreshold === 1 ? 'y doesn\'t' : 'ies don\'t'} meet the minimum ${minCompsForSuccess} comparables threshold.\n\nAdjust your Min Comps setting or re-run with different criteria to find more comparables.`);
      } else {
        alert(`No properties selected to set aside. Use the checkboxes to select rows.`);
      }
      return;
    }

    try {
      // Insert set-aside records into database
      const setAsideRecords = successful.map(r => ({
        job_id: jobData.id,
        subject_property_id: r.subject.id,
        subject_pams: r.subject.property_composite_key,
        subject_address: r.subject.property_location,
        search_criteria: compFilters,
        comparables: r.comparables.map(c => ({
          property_id: c.id,
          pams_id: c.property_composite_key,
          address: c.property_location,
          rank: c.rank,
          adjustedPrice: c.adjustedPrice,
          adjustmentPercent: c.adjustmentPercent,
          // Per-attribute breakdown — needed by DetailedAppraisalGrid.getAdjustment()
          // so restored set-aside rows render the same adjustment cells the user
          // approved at save time, without forcing a re-Evaluate.
          adjustments: c.adjustments || [],
        })),
        projected_assessment: r.projectedAssessment,
        confidence_score: r.confidenceScore,
        status: 'set_aside'
      }));

      const { error } = await supabase
        .from('job_cme_evaluations')
        .insert(setAsideRecords);

      if (error) throw error;

      // Reload saved evaluations to include newly set-aside ones
      await loadSavedEvaluations();

      // Remove newly set-aside IDs from checkbox selection
      const updatedSelection = new Set(selectedForSetAside);
      successful.forEach(r => updatedSelection.delete(r.subject.id));
      setSelectedForSetAside(updatedSelection);

      const newSetAsideIds = new Set(successful.map(s => s.subject.id));
      const remainingCount = evaluationResults.filter(r =>
        !setAsideSubjectIds.has(r.subject.id) && !newSetAsideIds.has(r.subject.id)
      ).length;

      alert(`${successful.length} properties set aside successfully. ${remainingCount} properties remain for re-evaluation.\n\nUse "Show All Results" to view set-aside properties, or "Show Remaining" to focus on what's left.`);

      // Switch to showing remaining only so user sees what still needs work
      setShowAllResults(false);

      // Auto-switch to 'keep' mode since user now has saved results
      setEvaluationMode('keep');

    } catch (error) {
      console.error('Error setting aside properties:', error);
      alert(`Failed to set aside properties: ${error.message}`);
    }
  };

  // ==================== SAVE TO APPEAL LOG ====================
  const handleSaveToAppealLog = async () => {
    if (!evaluationResults || evaluationResults.length === 0) return;

    try {
      let updatedCount = 0;

      for (const result of evaluationResults) {
        if (!result.projectedAssessment) continue;

        const { error } = await supabase
          .from('appeal_log')
          .update({
            cme_projected_value: result.projectedAssessment,
            updated_at: new Date().toISOString()
          })
          .eq('job_id', jobData.id)
          .eq('property_block', result.subject.property_block)
          .eq('property_lot', result.subject.property_lot)
          .eq('property_qualifier',
            result.subject.property_qualifier || '');

        if (!error) updatedCount++;
      }

      alert(`✅ Saved ${updatedCount} CME values to Appeal Log`);

    } catch (error) {
      console.error('Error saving to appeal log:', error);
      alert('Failed to save to Appeal Log: ' + error.message);
    }
  };

  // ==================== SAVE SET-ASIDE TO APPEAL LOG ====================
  const handleSaveSetAsideToAppealLog = async () => {
    if (!savedEvaluations || savedEvaluations.length === 0) return;

    try {
      let updatedCount = 0;

      for (const evaluation of savedEvaluations) {
        if (!evaluation.projected_assessment) continue;

        const pams = evaluation.subject_pams || '';
        const parts = pams.split('-');
        const block = parts[0] || '';
        const lot = parts[1] || '';
        const qualifier = parts.slice(2).join('-') || '';

        const { error } = await supabase
          .from('appeal_log')
          .update({
            cme_projected_value: evaluation.projected_assessment,
            updated_at: new Date().toISOString()
          })
          .eq('job_id', jobData.id)
          .eq('property_block', block)
          .eq('property_lot', lot)
          .eq('property_qualifier', qualifier);

        if (!error) updatedCount++;
      }

      alert(`Saved ${updatedCount} set-aside CME values to Appeal Log`);

    } catch (error) {
      console.error('Error saving set-aside to appeal log:', error);
      alert('Failed to save to Appeal Log: ' + error.message);
    }
  };

  // ==================== REMOVE FROM SET-ASIDE ====================
  const handleRemoveFromSetAside = async (evaluationId) => {
    if (!window.confirm('Remove this property from set-aside results?')) return;

    try {
      const { error } = await supabase
        .from('job_cme_evaluations')
        .delete()
        .eq('id', evaluationId);

      if (error) throw error;

      await loadSavedEvaluations();
    } catch (error) {
      console.error('Error removing from set-aside:', error);
      alert('Failed to remove: ' + error.message);
    }
  };

  // ==================== HELPER: AGGREGATE PROPERTY DATA ACROSS CARDS ====================
  // Helper to check if a card identifier is a main card
  const isMainCard = (cardValue) => {
    const card = (cardValue || '').toString().trim();
    if (vendorType === 'Microsystems') {
      const cardUpper = card.toUpperCase();
      return cardUpper === 'M' || cardUpper === 'MAIN' || cardUpper === '';
    } else { // BRT
      const cardNum = parseInt(card);
      return cardNum === 1 || card === '' || isNaN(cardNum);
    }
  };

  // Helper to get all cards for a property (main + additional)
  // For farms: includes both the 3A (base) and 3B/QFARM (farmland) parcels
  const getPropertyCards = (prop) => {
    if (!prop) return [prop];
    const block = prop.property_block || '';
    const lot = prop.property_lot || '';
    const qual = (prop.property_qualifier || '').trim().toUpperCase();

    // Normalize qualifier for farm grouping: 7/4/QFARM and 7/4 should group together
    // For matching purposes, treat Q-prefixed qualifiers (QFARM, etc.) as part of the
    // same base property (block/lot) as the non-qualified version. This allows
    // 3A farmhouse (7/4) and 3B farmland (7/4/QFARM) to aggregate together.
    const qualForMatching = qual.startsWith('Q') ? '' : qual;

    return properties.filter(p => {
      const pBlock = p.property_block || '';
      const pLot = p.property_lot || '';
      const pQual = (p.property_qualifier || '').trim().toUpperCase();
      const pQualForMatching = pQual.startsWith('Q') ? '' : pQual;

      // Match: same block/lot, and both have same non-Q qualifier (or both are Q-prefixed)
      return pBlock === block && pLot === lot && pQualForMatching === qualForMatching;
    });
  };

  // Helper to aggregate data across all cards for a property
  const aggregatePropertyData = (prop) => {
    const allCards = getPropertyCards(prop);
    if (allCards.length <= 1) return prop; // No additional cards, return as-is

    console.log(`🔗 Aggregating ${allCards.length} cards for ${prop.property_block}/${prop.property_lot}/${prop.property_qualifier}:`,
      allCards.map(c => `${c.property_addl_card}(${parseFloat(c.asset_lot_acre)||0}ac)`).join(' + '));

    const cardMode = marketLandData?.additional_card_handling_config?.mode === 'separate' ? 'separate' : 'combine';

    // Check if this is a farm property by looking at the class codes (3A or 3B).
    // This handles both the _pkg.is_farm_package flag AND cases where 3A and 3B
    // are on different sales records and don't share the same _pkg grouping.
    let isFarmProperty = false;
    for (const card of allCards) {
      const cls = (card.property_m4_class || card.property_class || '').toString().trim().toUpperCase();
      if (cls === '3A' || cls === '3B') {
        isFarmProperty = true;
        break;
      }
    }

    // In separate mode, keep additional cards (A, B, C) separate from the main card.
    // This applies to ALL properties including farms — if cardMode is 'separate',
    // return just the main card with a count of how many additional cards exist.
    // HOWEVER, for farm properties, we still need to calculate the combined lot acres
    // for use when farm sales mode is toggled ON.
    if (cardMode === 'separate') {
      // Separate mode: return early with just the main card
      // The farm_combined_lot_acre field from the DB is already in prop,
      // so just pass it through as-is
      return {
        ...prop,
        _additionalCardsCount: allCards.filter(p => !isMainCard(p.property_addl_card || p.additional_card)).length,
      };
    }

    const aggregated = { ...prop };

    // SUM fields (includes lot acre for farm properties with multiple cards like 3A + 3B)
    // IMPORTANT: For farm properties, we need to sum lot_acre across all cards (3A + 3B),
    // but we'll store it separately so we can choose between individual card acre or combined acre
    // depending on the farmSalesMode setting at display time.
    const sumFields = [
      'asset_sfla', 'asset_lot_acre', 'total_baths_calculated', 'asset_bathrooms', 'asset_bedrooms',
      'fireplace_count', 'asset_fireplaces', 'basement_area', 'fin_basement_area',
      'garage_area', 'det_garage_area', 'deck_area', 'patio_area', 'pool_area',
      'open_porch_area', 'enclosed_porch_area', 'barn_area', 'stable_area', 'pole_barn_area', 'ac_area'
    ];

    sumFields.forEach(field => {
      const total = allCards.reduce((sum, card) => sum + (parseFloat(card[field]) || 0), 0);
      if (total > 0) {
        if (field === 'asset_lot_acre') {
          console.log(`📊 Summing ${field}:`, allCards.map(c => parseFloat(c[field]) || 0).join(' + '), '=', total);
        }
        // For farm properties, preserve the main card's asset_lot_acre (don't overwrite it)
        // and store the combined total separately
        if (isFarmProperty && field === 'asset_lot_acre') {
          aggregated._combinedLotAcre = total;
        } else {
          aggregated[field] = total;
        }
      }
    });

    // AVERAGE: year_built
    const validYears = allCards
      .map(card => parseInt(card.asset_year_built))
      .filter(year => year > 1800 && year <= new Date().getFullYear());
    if (validYears.length > 0) {
      aggregated.asset_year_built = Math.round(validYears.reduce((a, b) => a + b, 0) / validYears.length);
    }

    // OR logic for boolean amenities
    const booleanFields = [
      'asset_basement', 'asset_fin_basement', 'asset_ac', 'asset_deck',
      'asset_patio', 'asset_open_porch', 'asset_enclosed_porch', 'asset_pool'
    ];

    booleanFields.forEach(field => {
      const hasAny = allCards.some(card => card[field] && card[field] !== 'No' && card[field] !== 'NONE');
      aggregated[field] = hasAny;
    });

    aggregated._additionalCardsCount = allCards.filter(p => !isMainCard(p.property_addl_card || p.additional_card)).length;

    // For farm properties, the combined lot acre is the sum of all cards (already stored in _combinedLotAcre).
    // The individual card's asset_lot_acre is preserved so we can show the right value based on farmSalesMode.
    if (isFarmProperty) {
      console.log(`🌾 Farm property detected: main card asset_lot_acre=${aggregated.asset_lot_acre}, combined=${aggregated._combinedLotAcre}`);
    }

    return aggregated;
  };

  // ==================== MANUAL BLQ EVALUATION (DETAILED TAB) ====================
  const handleManualEvaluate = async (syncToResults = false) => {
    setIsManualEvaluating(true);

    try {
      // Fetch subject property
      if (!manualSubject.block || !manualSubject.lot) {
        alert('Please enter Block and Lot for the subject property');
        setIsManualEvaluating(false);
        return;
      }

      // Mirror the bulk Evaluate readiness gate: confirm Adjustments Configuration,
      // Adjustments Grid defaults, AND Attribute Condition Config are all saved.
      // Without condition config, interior/exterior condition ranks silently return 0.
      try {
        const ackKey = `cme_eval_ack_${jobData?.id}`;
        const alreadyAcked = sessionStorage.getItem(ackKey) === '1';
        if (!alreadyAcked) {
          const { configMissing, adjustmentsMissing, conditionConfigMissing } = await checkAdjustmentReadiness();
          if (configMissing || adjustmentsMissing || conditionConfigMissing) {
            setPreEvalCheck({ configMissing, adjustmentsMissing, conditionConfigMissing });
            setIsManualEvaluating(false);
            return;
          }
          sessionStorage.setItem(ackKey, '1');
        }
      } catch (_) { /* non-critical */ }

      // Find subject by block, lot, qualifier (normalize for comparison)
      // Prefer the main card if multiple cards exist for this block/lot/qualifier
      const allMatches = properties.filter(p => {
        const blockMatch = (p.property_block || '').trim().toUpperCase() === manualSubject.block.trim().toUpperCase();
        const lotMatch = (p.property_lot || '').trim().toUpperCase() === manualSubject.lot.trim().toUpperCase();
        const qualMatch = (p.property_qualifier || '').trim().toUpperCase() === (manualSubject.qualifier || '').trim().toUpperCase();
        return blockMatch && lotMatch && qualMatch;
      });

      const subjectRaw = allMatches.length > 0
        ? (allMatches.find(p => isMainCard(p.property_addl_card)) || allMatches[0])
        : null;

      if (!subjectRaw) {
        alert(`Subject property not found: Block ${manualSubject.block}, Lot ${manualSubject.lot}${manualSubject.qualifier ? `, Qual ${manualSubject.qualifier}` : ''}\n\nMake sure the property exists in this job.`);
        setIsManualEvaluating(false);
        return;
      }

      // Aggregate subject data across all cards (main + additional)
      const subject = aggregatePropertyData(subjectRaw);

      // Fetch comparables
      const fetchedComps = [];
      const notFoundEntries = [];
      const noSalesDataEntries = [];

      for (const compEntry of manualComps) {
        if (compEntry.block && compEntry.lot) {
          const allCompMatches = properties.filter(p => {
            const blockMatch = (p.property_block || '').trim().toUpperCase() === compEntry.block.trim().toUpperCase();
            const lotMatch = (p.property_lot || '').trim().toUpperCase() === compEntry.lot.trim().toUpperCase();
            const qualMatch = (p.property_qualifier || '').trim().toUpperCase() === (compEntry.qualifier || '').trim().toUpperCase();
            return blockMatch && lotMatch && qualMatch;
          });

          const compRaw = allCompMatches.length > 0
            ? (allCompMatches.find(p => isMainCard(p.property_addl_card)) || allCompMatches[0])
            : null;

          if (!compRaw) {
            // Property not found in database
            notFoundEntries.push(`Block ${compEntry.block} Lot ${compEntry.lot}${compEntry.qualifier ? ` Qual ${compEntry.qualifier}` : ''}`);
          } else {
            // Property found - if no sales data, still load it as a soft warning
            // so the user can fill in sales_date / sales_price / sales_nu manually
            // in the export modal (e.g. when the most recent sale is a "cover"
            // and the real sampling-period sale needs to be entered by hand).
            if (!compRaw.sales_price) {
              noSalesDataEntries.push(`Block ${compEntry.block} Lot ${compEntry.lot} (${compRaw.property_location || 'N/A'})`);
            }

            // Aggregate comp data across all cards (main + additional)
            const comp = aggregatePropertyData(compRaw);

            // Calculate adjustments using aggregated data and sales_price as base
            const { adjustments, totalAdjustment, adjustedPrice, adjustmentPercent } =
              calculateAllAdjustments(subject, comp);

            const grossAdjustment = adjustments.reduce((sum, adj) => sum + Math.abs(adj.amount), 0);
            const compBasePrice = comp.sales_price || 0;
            const grossAdjustmentPercent = compBasePrice > 0
              ? (grossAdjustment / compBasePrice) * 100
              : 0;

            fetchedComps.push({
              ...comp,
              adjustments,
              totalAdjustment,
              grossAdjustment,
              grossAdjustmentPercent,
              adjustedPrice,
              adjustmentPercent,
              rank: fetchedComps.length + 1,
              weight: 0 // Will be calculated below
            });
          }
        }
      }

      // Show warnings for properties not found or missing sales data
      if (notFoundEntries.length > 0 || noSalesDataEntries.length > 0) {
        let warningMessage = '';
        if (notFoundEntries.length > 0) {
          warningMessage += `⚠️ Properties NOT FOUND in database:\n${notFoundEntries.join('\n')}\n\n`;
        }
        if (noSalesDataEntries.length > 0) {
          warningMessage += `⚠️ Properties found but have NO SALES DATA:\n${noSalesDataEntries.join('\n')}`;
        }
        alert(warningMessage.trim());
      }

      // Calculate weights and projected assessment
      let projectedAssessment = null;
      let confidenceScore = 0;

      if (fetchedComps.length >= 1) {
        const totalInverseAdjPct = fetchedComps.reduce((sum, comp) => {
          return sum + (1 / (Math.abs(comp.adjustmentPercent) + 1));
        }, 0);

        fetchedComps.forEach(comp => {
          comp.weight = (1 / (Math.abs(comp.adjustmentPercent) + 1)) / totalInverseAdjPct;
        });

        projectedAssessment = fetchedComps.reduce((sum, comp) => {
          return sum + (comp.adjustedPrice * comp.weight);
        }, 0);

        const avgAdjPct = fetchedComps.reduce((sum, c) => sum + Math.abs(c.adjustmentPercent), 0) / fetchedComps.length;
        confidenceScore = Math.max(0, Math.min(100,
          (fetchedComps.length / 5) * 100 - (avgAdjPct * 2)
        ));
      }

      const updatedResult = {
        subject,
        comparables: fetchedComps,
        projectedAssessment: projectedAssessment ? Math.round(projectedAssessment) : null,
        confidenceScore: Math.round(confidenceScore),
        hasSubjectSale: false
      };

      setManualEvaluationResult(updatedResult);

      // Detailed "Evaluate and update" without an active set and without an
      // editingResultIndex: auto-create a fresh single-subject result set so
      // the work is persisted immediately. The user can rename inline later.
      if (syncToResults && editingResultIndex === null && !activeResultSetId) {
        const newResultsArr = [updatedResult];
        setEvaluationResults(newResultsArr);
        try {
          await autoCreateResultSet(newResultsArr, [subject], 0);
        } catch (autoErr) {
          console.warn('Auto-create result set after Detailed Evaluate failed (non-fatal):', autoErr);
        }
      }

      // ✅ Sync changes back to evaluationResults ONLY if syncToResults flag is true and we're editing
      if (syncToResults && editingResultIndex !== null && evaluationResults && evaluationResults.length > editingResultIndex) {
        const updatedResults = [...evaluationResults];
        updatedResults[editingResultIndex] = updatedResult;
        setEvaluationResults(updatedResults);
        console.log(`✅ Updated result row ${editingResultIndex} in Search and Results tab`);

        // Clear editingResultIndex so the next Evaluate-and-Update works on a fresh slate
        // and doesn't overwrite the same row again
        setEditingResultIndex(null);

        // Auto-persist back to the loaded saved set so the user doesn't have
        // to switch tabs and re-save. Only fires when an active set is loaded
        // (set in handleLoadResultSet / handleSaveResultSet). The plain
        // "Evaluate" button passes syncToResults=false and stays a sandbox.
        if (activeResultSetId) {
          try {
            const serialized = updatedResults.map(r => ({
              subject: { ...r.subject },
              comparables: (r.comparables || []).map(c => ({
                ...c,
                isSubjectSale: c.isSubjectSale || false,
                weight: c.weight || 0,
              })),
              totalFound: r.totalFound,
              totalValid: r.totalValid,
              projectedAssessment: r.projectedAssessment,
              confidenceScore: r.confidenceScore,
              hasSubjectSale: r.hasSubjectSale,
            }));
            const { error: persistError } = await supabase
              .from('job_cme_result_sets')
              .update({
                results: serialized,
                updated_at: new Date().toISOString(),
              })
              .eq('id', activeResultSetId);
            if (persistError) throw persistError;
            console.log(`💾 Auto-saved updates to result set "${activeResultSetName}"`);
            await loadSavedResultSets();
          } catch (persistError) {
            console.error('Error auto-saving to result set:', persistError);
            alert(`Evaluation succeeded but auto-save to "${activeResultSetName}" failed: ${persistError.message}\n\nUse "Save Result Set" in Search & Results to retry.`);
          }
        }
      } else {
        console.log(`✅ Manual evaluation complete: ${fetchedComps.length} comps found`);
      }

    } catch (error) {
      console.error('Error in manual evaluation:', error);
      alert(`Evaluation failed: ${error.message}`);
    } finally {
      setIsManualEvaluating(false);
    }
  };

  const handleClearManualComps = () => {
    setManualComps([
      { block: '', lot: '', qualifier: '' },
      { block: '', lot: '', qualifier: '' },
      { block: '', lot: '', qualifier: '' },
      { block: '', lot: '', qualifier: '' },
      { block: '', lot: '', qualifier: '' }
    ]);
    setManualEvaluationResult(null);
    setEditingResultIndex(null); // Clear the tracking index when clearing comps
  };

  // ==================== EVALUATE COMPARABLES ====================
  // Verifies the user has saved the Adjustments Configuration AND the Adjustments grid
  // before letting an Evaluate run go through. Only blocks the FIRST evaluate per session per job.
  const checkAdjustmentReadiness = async () => {
    if (!jobData?.id) return { configMissing: false, adjustmentsMissing: false, conditionConfigMissing: false };
    try {
      const [{ data: settingsRows }, { data: gridRows }] = await Promise.all([
        supabase
          .from('job_settings')
          .select('setting_key')
          .eq('job_id', jobData.id)
          .like('setting_key', 'adjustment_codes_%'),
        supabase
          .from('job_adjustment_grid')
          .select('id, is_default')
          .eq('job_id', jobData.id)
      ]);
      const configMissing = !settingsRows || settingsRows.length === 0;
      const hasDefaults = (gridRows || []).some(r => r.is_default === true);
      const adjustmentsMissing = !hasDefaults;
      const condCfg = jobData?.attribute_condition_config;
      const conditionConfigMissing = !condCfg ||
        (typeof condCfg === 'object' && !condCfg.interior && !condCfg.exterior);
      return { configMissing, adjustmentsMissing, conditionConfigMissing };
    } catch (e) {
      console.warn('Pre-evaluate readiness check failed (allowing evaluate):', e?.message);
      return { configMissing: false, adjustmentsMissing: false, conditionConfigMissing: false };
    }
  };

  const handleEvaluate = async () => {
    // Validate: adjustment bracket must be selected
    if (!compFilters.adjustmentBracket) {
      alert('Please select an Adjustment Bracket before evaluating.');
      return;
    }

    // First-evaluate-per-session readiness check: confirm Adjustments Configuration AND
    // the adjustments grid have been saved at least once. Only shown the first time per
    // session per job to keep subsequent evaluates frictionless.
    try {
      const ackKey = `cme_eval_ack_${jobData?.id}`;
      const alreadyAcked = sessionStorage.getItem(ackKey) === '1';
      if (!alreadyAcked) {
        const { configMissing, adjustmentsMissing, conditionConfigMissing } = await checkAdjustmentReadiness();
        if (configMissing || adjustmentsMissing || conditionConfigMissing) {
          setPreEvalCheck({ configMissing, adjustmentsMissing, conditionConfigMissing });
          return; // Block evaluate until user resolves
        }
        sessionStorage.setItem(ackKey, '1');
      }
    } catch (_) { /* non-critical */ }

    // A typed Block/Lot row that was never turned into a chip (no Enter / Qual blur)
    // used to be ignored, so Evaluate silently ran the whole town.
    const typedKeys = pendingBlockLotRows
      .filter(r => (r.block || '').trim() && (r.lot || '').trim())
      .map(r => `${r.block.trim()}-${r.lot.trim()}${(r.qualifier || '').trim() ? `-${r.qualifier.trim()}` : ''}`);
    const halfTyped = pendingBlockLotRows.some(r =>
      ((r.block || '').trim() || (r.lot || '').trim()) && !((r.block || '').trim() && (r.lot || '').trim())
    );
    if (halfTyped) {
      alert('A Block/Lot row is missing its Block or Lot. Finish it or remove it before evaluating.');
      return;
    }
    const effectiveManualProperties = [...new Set([...manualProperties, ...typedKeys])];
    if (typedKeys.length > 0) {
      setManualProperties(effectiveManualProperties);
      setPendingBlockLotRows(prev => prev.filter(r => !((r.block || '').trim() && (r.lot || '').trim())));
    }

    cancelEvaluationRef.current = false;
    setIsEvaluating(true);
    setEvaluationProgress({ current: 0, total: 0 });

    try {
      // Step 1: Determine subject properties
      // HARD RULE: Only evaluate properties with building_class > 10
      // This excludes commercial (1-4), exempt (15A/B/C), and vacant land (1)
      const isResidentialProperty = (p) => {
        const buildingClass = parseInt(p.asset_building_class) || 0;
        return buildingClass > 10;
      };

      let subjects = [];

      if (effectiveManualProperties.length > 0) {
        // Use manually entered properties (match by block/lot/qualifier, same as detailed tab)
        // For multi-card properties, prefer the main card only
        const subjectsByBaseKey = {};
        effectiveManualProperties.forEach(key => {
          const parts = key.split('-');
          const block = (parts[0] || '').trim().toUpperCase();
          const lot = (parts[1] || '').trim().toUpperCase();
          const qual = (parts[2] || '').trim().toUpperCase();
          const baseKey = `${block}|${lot}|${qual}`;
          if (!subjectsByBaseKey[baseKey]) {
            subjectsByBaseKey[baseKey] = { block, lot, qual };
          }
        });

        subjects = Object.values(subjectsByBaseKey)
          .map(({ block, lot, qual }) => {
            const matches = properties.filter(p => {
              if (!isResidentialProperty(p)) return false;
              const blockMatch = (p.property_block || '').trim().toUpperCase() === block;
              const lotMatch = (p.property_lot || '').trim().toUpperCase() === lot;
              const qualMatch = (p.property_qualifier || '').trim().toUpperCase() === qual;
              return blockMatch && lotMatch && qualMatch;
            });
            // Prefer the main card if multiple cards exist
            return matches.length > 0
              ? (matches.find(p => isMainCard(p.property_addl_card)) || matches[0])
              : null;
          })
          .filter(p => p !== null);
      } else {
        // Use VCS + Type/Use filters
        subjects = properties.filter(p => {
          // Must be residential (building_class > 10)
          if (!isResidentialProperty(p)) return false;
          if (subjectVCS.length > 0 && !subjectVCS.includes(p.property_vcs)) return false;
          if (subjectTypeUse.length > 0 && !subjectTypeUse.includes(p.asset_type_use)) return false;
          return true;
        });
      }

      if (subjects.length === 0) {
        alert('No subject properties match your criteria.\n\nNote: Only residential properties (Class 2+) can be evaluated. Commercial, exempt, and vacant land are excluded.');
        setIsEvaluating(false);
        setEvaluationProgress({ current: 0, total: 0 });
        return;
      }

      console.log(`🔍 Found ${subjects.length} subject properties matching criteria`);

      // Handle evaluation mode: fresh vs keep
      if (evaluationMode === 'fresh') {
        // Delete ALL existing evaluations for this job
        const { error: deleteError } = await supabase
          .from('job_cme_evaluations')
          .delete()
          .eq('job_id', jobData.id);

        if (deleteError) {
          console.error('Error clearing evaluations:', deleteError);
        } else {
          console.log('🗑️ Cleared all previous evaluations (fresh mode)');
        }
        setSavedEvaluations([]);
        setSetAsideSubjectIds(new Set());
        setShowAllResults(true);
      } else {
        // Keep mode: exclude properties that already have set_aside results
        const setAsidePropertyIds = new Set(
          savedEvaluations.map(e => e.subject_property_id)
        );
        const totalBefore = subjects.length;
        subjects = subjects.filter(s => !setAsidePropertyIds.has(s.id));
        const excluded = totalBefore - subjects.length;

        console.log(`📌 Keep mode: ${excluded} properties already set aside, ${subjects.length} remaining to evaluate`);

        if (subjects.length === 0) {
          alert(`All matching properties already have saved results (${excluded} set aside).\n\nSwitch to "Fresh evaluation" to re-evaluate them, or adjust your "What" criteria to target different properties.`);
          setIsEvaluating(false);
          setEvaluationProgress({ current: 0, total: 0 });
          return;
        }

        // Delete only non-set-aside evaluations for remaining subjects (re-evaluate them)
        const remainingIds = subjects.map(s => s.id);
        const { error: deleteError } = await supabase
          .from('job_cme_evaluations')
          .delete()
          .eq('job_id', jobData.id)
          .in('subject_property_id', remainingIds)
          .neq('status', 'set_aside');

        if (deleteError) {
          console.error('Error clearing non-saved evaluations:', deleteError);
        }
      }

      console.log(`🔍 Evaluating ${subjects.length} subject properties...`);

      // Step 2: Get eligible sales from the curated Sales Pool
      let eligibleSales = getEligibleSales();

      // Apply manual sales overrides (Microsystems) — ensure override prices are used in calculations
      if (vendorType === 'Microsystems' && manualSalesData.length > 0) {
        const manualSalesMap = {};
        manualSalesData.forEach(manual => {
          const baseKey = `${manual.property_block || ''}-${manual.property_lot || ''}-${manual.property_qualifier || ''}`;
          manualSalesMap[baseKey] = manual;
        });
        const beforeCount = eligibleSales.length;
        eligibleSales = eligibleSales.map(sale => {
          const baseKey = `${sale.property_block || ''}-${sale.property_lot || ''}-${sale.property_qualifier || ''}`;
          const override = manualSalesMap[baseKey];
          if (override) {
            console.log(`✅ Applying override to ${baseKey}: ${sale.sales_price} → ${override.sales_price}`);
            return {
              ...sale,
              sales_price: override.sales_price,
              sales_date: override.sales_date,
              sales_nu: override.sales_nu || null,
              sales_book: override.sales_book,
              sales_page: override.sales_page,
              _isManualSale: true,
            };
          }
          return sale;
        });
        console.log(`📊 Applied ${manualSalesData.length} manual sales overrides to ${beforeCount} eligible sales`);
      }

      console.log(`📊 Found ${eligibleSales.length} eligible sales from Sales Pool`);

      if (eligibleSales.length === 0) {
        alert(`No eligible sales found for comparison.\n\nThe Sales Pool (${compFilters.salesDateStart} to ${compFilters.salesDateEnd}) has no included sales.\n\nGo to the Sales Pool tab to adjust your date range, codes, or manually include sales.`);
        setIsEvaluating(false);
        setEvaluationProgress({ current: 0, total: 0 });
        return;
      }

      // Log adjustment configuration
      const bracketLabel = compFilters.adjustmentBracket === 'auto' ? 'auto' :
        compFilters.adjustmentBracket?.startsWith('bracket_') ?
        CME_BRACKETS[parseInt(compFilters.adjustmentBracket.replace('bracket_', ''))]?.label || compFilters.adjustmentBracket :
        compFilters.adjustmentBracket;

      console.log(`📊 Adjustment Configuration:`);
      console.log(`   - Grid entries: ${adjustmentGrid.length}`);
      console.log(`   - Selected bracket: ${compFilters.adjustmentBracket} (${bracketLabel})`);
      console.log(`   - Custom brackets: ${customBrackets.length}`);

      if (adjustmentGrid.length === 0) {
        console.warn(`⚠️  WARNING: No adjustment grid entries found!`);
        console.warn(`   All adjustments will be $0. Configure adjustments in the Adjustments tab first.`);
      }

      // Note: Evaluation can proceed even without adjustment grid - comps will have $0 adjustments
      // This allows users to see comp matches before setting up adjustments

      // Step 3: Pre-aggregate all eligible sales across cards (main + additional)
      // This ensures filters AND adjustments use correct totals for multi-card properties
      const aggregatedSales = eligibleSales.map(s => aggregatePropertyData(s));
      console.log(`📊 Aggregated ${aggregatedSales.length} eligible sales (multi-card data merged)`);

      // Step 4: For each subject, find matching comparables
      const results = [];
      setEvaluationProgress({ current: 0, total: subjects.length });

      // Process in batches for UI progress updates
      const BATCH_SIZE = 25;

      // Pre-check: if Auto mode with bracket mappings, log mapping info
      const isAutoWithMappings = compFilters.adjustmentBracket === 'auto' && bracketMappings.length > 0;
      if (isAutoWithMappings) {
        console.log(`🗺️ Auto mode with ${bracketMappings.length} bracket mapping(s) active`);
      }

      for (let i = 0; i < subjects.length; i++) {
        if (cancelEvaluationRef.current) break;
        // Aggregate subject data across all cards (main + additional)
        const subject = aggregatePropertyData(subjects[i]);

        // Resolve bracket mapping for this subject (Auto mode with mappings)
        const subjectMapping = isAutoWithMappings ? getBracketMapping(subject) : null;

        // Update progress counter
        setEvaluationProgress({ current: i + 1, total: subjects.length });

        // Yield to UI every batch so counter updates
        if (i % BATCH_SIZE === 0) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        // Debug: Log first property's matching process
        const isFirstProperty = i === 0;
        if (isFirstProperty) {
          console.log(`\n🔍 DEBUG: Matching comps for first subject property:`);
          console.log(`   Subject: ${subject.property_block}-${subject.property_lot}`);
          console.log(`   VCS: ${subject.property_vcs}, Type: ${subject.asset_type_use}`);
          console.log(`   Year Built: ${subject.asset_year_built}, SFLA: ${subject.asset_sfla}`);
          console.log(`   Eligible sales pool: ${eligibleSales.length}`);
          if (subjectMapping) {
            console.log(`   🗺️ Mapped bracket: ${subjectMapping.bracket}`);
          }
        }

        let debugFilters = {
          self: 0,
          salesCodes: 0,
          salesDate: 0,
          vcs: 0,
          neighborhood: 0,
          yearBuilt: 0,
          size: 0,
          zone: 0,
          buildingClass: 0,
          typeUse: 0,
          style: 0,
          model: 0,
          misc: 0,
          storyHeight: 0,
          view: 0,
          passed: 0
        };

        const matchingComps = aggregatedSales.filter(comp => {
          // Helper: log why a specific comp is excluded (for first property debug)
          const logExclusion = (reason, details) => {
            if (isFirstProperty) {
              console.log(`   🚫 ${comp.property_block}-${comp.property_lot}: excluded by ${reason}${details ? ` (${details})` : ''}`);
            }
          };

          // Exclude self
          if (comp.property_composite_key === subject.property_composite_key) {
            if (isFirstProperty) debugFilters.self++;
            return false;
          }

          // Note: Sales codes and date range filtering is handled by the Sales Pool tab.
          // The eligible sales passed to this loop are already curated by the pool.

          // Distance filter (Haversine miles from subject). Only applied when
          // the user set a positive radius AND the subject has lat/lng. Comps
          // missing coords are excluded under this rule — they can't be
          // distance-checked, so including them would silently break the cap.
          const maxDistance = parseFloat(compFilters.maxDistanceMiles);
          if (Number.isFinite(maxDistance) && maxDistance > 0) {
            const sLat = parseFloat(subject.property_latitude);
            const sLng = parseFloat(subject.property_longitude);
            if (Number.isFinite(sLat) && Number.isFinite(sLng)) {
              const cLat = parseFloat(comp.property_latitude);
              const cLng = parseFloat(comp.property_longitude);
              if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) {
                if (isFirstProperty) debugFilters.distance = (debugFilters.distance || 0) + 1;
                logExclusion('distance', 'comp not geocoded');
                return false;
              }
              const miles = distanceMiles([sLat, sLng], [cLat, cLng]);
              if (miles == null || miles > maxDistance) {
                if (isFirstProperty) debugFilters.distance = (debugFilters.distance || 0) + 1;
                logExclusion('distance', `${miles?.toFixed(2)} mi > ${maxDistance} mi cap`);
                return false;
              }
              // Stash miles on the comp so the results table can show it
              // without a second Haversine pass.
              comp._distanceMiles = miles;
            }
          }

          // VCS filter - always user-controlled via comp filters
          if (compFilters.sameVCS) {
            if (comp.property_vcs !== subject.property_vcs) {
              if (isFirstProperty) debugFilters.vcs++;
              logExclusion('VCS', `comp=${comp.property_vcs} vs subject=${subject.property_vcs}`);
              return false;
            }
          } else if (compFilters.vcs.length > 0) {
            if (!compFilters.vcs.includes(comp.property_vcs)) {
              if (isFirstProperty) debugFilters.vcs++;
              logExclusion('VCS filter list', `comp=${comp.property_vcs}`);
              return false;
            }
          }

          // Neighborhood filter
          if (compFilters.sameNeighborhood) {
            if (comp.asset_neighborhood !== subject.asset_neighborhood) {
              if (isFirstProperty) debugFilters.neighborhood++;
              logExclusion('neighborhood', `comp=${comp.asset_neighborhood} vs subject=${subject.asset_neighborhood}`);
              return false;
            }
          } else if (compFilters.neighborhood.length > 0) {
            if (!compFilters.neighborhood.includes(comp.asset_neighborhood)) {
              if (isFirstProperty) debugFilters.neighborhood++;
              logExclusion('neighborhood filter list', `comp=${comp.asset_neighborhood}`);
              return false;
            }
          }

          // Lot size filter
          if (compFilters.sameLotSize) {
            const subjectLotAcre = subject.asset_lot_acre || 0;
            const compLotAcre = comp.asset_lot_acre || 0;
            if (subjectLotAcre > 0 && compLotAcre > 0) {
              const tolerance = subjectLotAcre * 0.25;
              if (Math.abs(compLotAcre - subjectLotAcre) > tolerance) {
                if (isFirstProperty) debugFilters.lotSize = (debugFilters.lotSize || 0) + 1;
                logExclusion('lot size', `comp=${compLotAcre} vs subject=${subjectLotAcre} (25% tolerance=${tolerance.toFixed(2)})`);
                return false;
              }
            }
          } else if (compFilters.lotAcreMin || compFilters.lotAcreMax) {
            const compLotAcre = comp.asset_lot_acre || 0;
            if (compFilters.lotAcreMin && compLotAcre < parseFloat(compFilters.lotAcreMin)) {
              if (isFirstProperty) debugFilters.lotSize = (debugFilters.lotSize || 0) + 1;
              logExclusion('lot size min', `comp=${compLotAcre} < min=${compFilters.lotAcreMin}`);
              return false;
            }
            if (compFilters.lotAcreMax && compLotAcre > parseFloat(compFilters.lotAcreMax)) {
              if (isFirstProperty) debugFilters.lotSize = (debugFilters.lotSize || 0) + 1;
              logExclusion('lot size max', `comp=${compLotAcre} > max=${compFilters.lotAcreMax}`);
              return false;
            }
          }

          // Year built filter
          if (compFilters.useBuiltRange) {
            if (compFilters.builtYearMin && comp.asset_year_built < parseInt(compFilters.builtYearMin)) {
              if (isFirstProperty) debugFilters.yearBuilt++;
              logExclusion('year built min', `comp=${comp.asset_year_built} < min=${compFilters.builtYearMin}`);
              return false;
            }
            if (compFilters.builtYearMax && comp.asset_year_built > parseInt(compFilters.builtYearMax)) {
              if (isFirstProperty) debugFilters.yearBuilt++;
              logExclusion('year built max', `comp=${comp.asset_year_built} > max=${compFilters.builtYearMax}`);
              return false;
            }
          } else if (compFilters.builtWithinYears > 0) {
            // Only apply tolerance filter if it's set to > 0
            // When cleared (0), no year built restriction applies
            // Normalize pre-1925 year built to 1925 for comparison purposes only.
            // Historic homes (1790, 1850, 1910, etc.) are all treated as 1925 so they can match each other.
            const YEAR_FLOOR = 1925;
            const normalizedCompYear = Math.max(comp.asset_year_built || 0, YEAR_FLOOR);
            const normalizedSubjectYear = Math.max(subject.asset_year_built || 0, YEAR_FLOOR);
            const yearDiff = Math.abs(normalizedCompYear - normalizedSubjectYear);
            if (yearDiff > compFilters.builtWithinYears) {
              if (isFirstProperty) debugFilters.yearBuilt++;
              logExclusion('year built', `diff=${yearDiff} > limit=${compFilters.builtWithinYears} (comp=${comp.asset_year_built}→${normalizedCompYear}, subject=${subject.asset_year_built}→${normalizedSubjectYear})`);
              return false;
            }
          }

          // Size filter — uses adjusted SFLA on both sides so the math lines
          // up with what the Detailed grid and sales pool table display.
          const compAdjSfla = getAdjustedSFLA(comp) || 0;
          const subjectAdjSfla = getAdjustedSFLA(subject) || 0;
          if (compFilters.useSizeRange) {
            if (compFilters.sizeMin && compAdjSfla < parseInt(compFilters.sizeMin)) {
              if (isFirstProperty) debugFilters.size++;
              logExclusion('SFLA min', `comp=${compAdjSfla} < min=${compFilters.sizeMin}`);
              return false;
            }
            if (compFilters.sizeMax && compAdjSfla > parseInt(compFilters.sizeMax)) {
              if (isFirstProperty) debugFilters.size++;
              logExclusion('SFLA max', `comp=${compAdjSfla} > max=${compFilters.sizeMax}`);
              return false;
            }
          } else if (compFilters.sizeWithinSqft > 0) {
            // Only apply tolerance filter if it's set to > 0
            // When cleared (0), no size restriction applies
            const sizeDiff = Math.abs(compAdjSfla - subjectAdjSfla);
            if (sizeDiff > compFilters.sizeWithinSqft) {
              if (isFirstProperty) debugFilters.size++;
              logExclusion('SFLA', `diff=${sizeDiff} > limit=${compFilters.sizeWithinSqft} (comp=${compAdjSfla}, subject=${subjectAdjSfla})`);
              return false;
            }
          }

          // Zone filter
          if (compFilters.sameZone) {
            if (comp.asset_zoning !== subject.asset_zoning) {
              if (isFirstProperty) debugFilters.zone++;
              logExclusion('zone', `comp=${comp.asset_zoning} vs subject=${subject.asset_zoning}`);
              return false;
            }
          } else if (compFilters.zone.length > 0) {
            if (!compFilters.zone.includes(comp.asset_zoning)) {
              if (isFirstProperty) debugFilters.zone++;
              logExclusion('zone filter list', `comp=${comp.asset_zoning}`);
              return false;
            }
          }

          // Building class filter
          if (compFilters.sameBuildingClass) {
            if (comp.asset_building_class !== subject.asset_building_class) {
              if (isFirstProperty) debugFilters.buildingClass++;
              logExclusion('building class', `comp=${comp.asset_building_class} vs subject=${subject.asset_building_class}`);
              return false;
            }
          } else if (compFilters.buildingClass.length > 0) {
            if (!compFilters.buildingClass.includes(comp.asset_building_class)) {
              if (isFirstProperty) debugFilters.buildingClass++;
              logExclusion('building class filter list', `comp=${comp.asset_building_class}`);
              return false;
            }
          }

          // Type/Use filter
          if (compFilters.sameTypeUse) {
            if (comp.asset_type_use !== subject.asset_type_use) {
              if (isFirstProperty) debugFilters.typeUse++;
              logExclusion('type/use', `comp=${comp.asset_type_use} vs subject=${subject.asset_type_use}`);
              return false;
            }
          } else if (compFilters.typeUse.length > 0) {
            if (!compFilters.typeUse.includes(comp.asset_type_use)) {
              if (isFirstProperty) debugFilters.typeUse++;
              logExclusion('type/use filter list', `comp=${comp.asset_type_use}`);
              return false;
            }
          }

          // Style filter
          if (compFilters.sameStyle) {
            if (comp.asset_design_style !== subject.asset_design_style) {
              if (isFirstProperty) debugFilters.style++;
              logExclusion('style', `comp=${comp.asset_design_style} vs subject=${subject.asset_design_style}`);
              return false;
            }
          } else if (compFilters.style.length > 0) {
            if (!compFilters.style.includes(comp.asset_design_style)) {
              if (isFirstProperty) debugFilters.style++;
              logExclusion('style filter list', `comp=${comp.asset_design_style}`);
              return false;
            }
          }

          // Model filter
          if (compFilters.sameModel) {
            if ((comp.asset_model || '') !== (subject.asset_model || '')) {
              if (isFirstProperty) debugFilters.model++;
              logExclusion('model', `comp=${comp.asset_model} vs subject=${subject.asset_model}`);
              return false;
            }
          } else if (compFilters.model?.length > 0) {
            if (!compFilters.model.includes(comp.asset_model)) {
              if (isFirstProperty) debugFilters.model++;
              logExclusion('model filter list', `comp=${comp.asset_model}`);
              return false;
            }
          }

          // Misc filter. With matchMiscSubject, the comp must carry exactly the same
          // subset of the selected codes as the subject (e.g. Elevated subject -> Elevated comps).
          if (compFilters.misc?.length > 0) {
            const selected = compFilters.misc;
            const compSel = getMiscCodes(comp, vendorType).filter(c => selected.includes(c)).sort();
            if (compFilters.matchMiscSubject) {
              const subjSel = getMiscCodes(subject, vendorType).filter(c => selected.includes(c)).sort();
              if (compSel.join('|') !== subjSel.join('|')) {
                if (isFirstProperty) debugFilters.misc++;
                logExclusion('misc (match subject)', `comp=${compSel.join(',')} vs subject=${subjSel.join(',')}`);
                return false;
              }
            } else if (compSel.length === 0) {
              if (isFirstProperty) debugFilters.misc++;
              logExclusion('misc filter list', `comp has none of ${selected.join(',')}`);
              return false;
            }
          }

          // Story height filter
          if (compFilters.sameStoryHeight) {
            if (comp.asset_story_height !== subject.asset_story_height) {
              if (isFirstProperty) debugFilters.storyHeight++;
              logExclusion('story height', `comp=${comp.asset_story_height} vs subject=${subject.asset_story_height}`);
              return false;
            }
          } else if (compFilters.storyHeight.length > 0) {
            if (!compFilters.storyHeight.includes(comp.asset_story_height)) {
              if (isFirstProperty) debugFilters.storyHeight++;
              logExclusion('story height filter list', `comp=${comp.asset_story_height}`);
              return false;
            }
          }

          // View filter
          if (compFilters.sameView) {
            if (comp.asset_view !== subject.asset_view) {
              if (isFirstProperty) debugFilters.view++;
              logExclusion('view', `comp=${comp.asset_view} vs subject=${subject.asset_view}`);
              return false;
            }
          } else if (compFilters.view.length > 0) {
            if (!compFilters.view.includes(comp.asset_view)) {
              if (isFirstProperty) debugFilters.view++;
              logExclusion('view filter list', `comp=${comp.asset_view}`);
              return false;
            }
          }

          // Farm sales filter - segregate farm and non-farm sales (using centralized _pkg)
          const compPkgInfo = comp._pkg;
          const compIsFarm = compPkgInfo?.is_farm_package || comp.property_m4_class === '3A';

          if (compFilters.farmSalesMode) {
            // Farm Sales Mode ON: segregate farm and non-farm
            const subjectPkgInfo = subject._pkg;
            const subjectIsFarm = subjectPkgInfo?.is_farm_package || subject.property_m4_class === '3A';

            if (subjectIsFarm) {
              if (!compIsFarm) {
                if (isFirstProperty) debugFilters.farmSales = (debugFilters.farmSales || 0) + 1;
                logExclusion('farm (subject is farm, comp is not)', '');
                return false;
              }
              if (!comp.sales_price || comp.sales_price <= 0) {
                if (isFirstProperty) debugFilters.farmSales = (debugFilters.farmSales || 0) + 1;
                logExclusion('farm (comp has no sales price)', `sales_price=${comp.sales_price}`);
                return false;
              }
            }

            if (!subjectIsFarm && compIsFarm) {
              if (isFirstProperty) debugFilters.farmSales = (debugFilters.farmSales || 0) + 1;
              logExclusion('farm (subject not farm, comp is farm)', '');
              return false;
            }
          } else {
            if (compIsFarm) {
              if (isFirstProperty) debugFilters.farmSales = (debugFilters.farmSales || 0) + 1;
              logExclusion('farm (farm mode off)', '');
              return false;
            }
          }

          if (isFirstProperty) debugFilters.passed++;
          return true;
        });

        // Log debug results for first property
        if (isFirstProperty) {
          console.log(`\n📊 Filter Results:`);
          console.log(`   ❌ Excluded (self): ${debugFilters.self}`);
          console.log(`   ❌ Failed sales codes: ${debugFilters.salesCodes}`);
          console.log(`   ❌ Failed sales date: ${debugFilters.salesDate}`);
          console.log(`   ❌ Failed VCS: ${debugFilters.vcs}`);
          console.log(`   ❌ Failed neighborhood: ${debugFilters.neighborhood}`);
          console.log(`   ❌ Failed year built: ${debugFilters.yearBuilt}`);
          console.log(`   ❌ Failed size (SFLA): ${debugFilters.size}`);
          console.log(`   ❌ Failed zone: ${debugFilters.zone}`);
          console.log(`   ❌ Failed building class: ${debugFilters.buildingClass}`);
          console.log(`   ❌ Failed type/use: ${debugFilters.typeUse}`);
          console.log(`   ❌ Failed style: ${debugFilters.style}`);
          console.log(`   ❌ Failed model: ${debugFilters.model}`);
          console.log(`   ❌ Failed misc: ${debugFilters.misc}`);
          console.log(`   ❌ Failed story height: ${debugFilters.storyHeight}`);
          console.log(`   ❌ Failed view: ${debugFilters.view}`);
          console.log(`   ❌ Failed farm sales: ${debugFilters.farmSales || 0}`);
          console.log(`   ✅ Passed initial filters: ${debugFilters.passed}`);
        }

        // Calculate adjustments for each comparable (already aggregated via aggregatedSales)
        const compsWithAdjustments = matchingComps.map(comp => {
          const { adjustments, totalAdjustment, adjustedPrice, adjustmentPercent } =
            calculateAllAdjustments(subject, comp, subjectMapping?.bracket);

          const grossAdjustment = adjustments.reduce((sum, adj) => sum + Math.abs(adj.amount), 0);
          const compBasePrice = comp.sales_price || 0;
          const grossAdjustmentPercent = compBasePrice > 0
            ? (grossAdjustment / compBasePrice) * 100
            : 0;

          // Apply adjustment tolerance filters
          let passesTolerance = true;

          // Individual adjustment tolerance
          if (compFilters.individualAdjPct > 0) {
            const hasLargeAdjustment = adjustments.some(adj =>
              compBasePrice > 0 && Math.abs((adj.amount / compBasePrice) * 100) > compFilters.individualAdjPct
            );
            if (hasLargeAdjustment) passesTolerance = false;
          }

          // Net adjustment tolerance
          if (compFilters.netAdjPct > 0) {
            if (Math.abs(adjustmentPercent) > compFilters.netAdjPct) passesTolerance = false;
          }

          // Gross adjustment tolerance (sum of absolute values)
          if (compFilters.grossAdjPct > 0) {
            if (grossAdjustmentPercent > compFilters.grossAdjPct) passesTolerance = false;
          }

          return {
            ...comp,
            adjustments,
            totalAdjustment,
            grossAdjustment,
            grossAdjustmentPercent,
            adjustedPrice,
            adjustmentPercent,
            passesTolerance
          };
        });

        // Filter by tolerance
        let validComps = compsWithAdjustments.filter(c => c.passesTolerance);

        // Debug tolerance filtering
        if (isFirstProperty) {
          const failedTolerance = compsWithAdjustments.length - validComps.length;
          console.log(`\n🎯 Adjustment Tolerance Results:`);
          console.log(`   Before tolerance: ${compsWithAdjustments.length} comps`);
          console.log(`   ❌ Failed tolerance: ${failedTolerance}`);
          console.log(`   ✅ Passed tolerance: ${validComps.length}`);
          if (compFilters.individualAdjPct > 0) {
            console.log(`      Individual adj limit: ${compFilters.individualAdjPct}%`);
          }
          if (compFilters.netAdjPct > 0) {
            console.log(`      Net adj limit: ${compFilters.netAdjPct}%`);
          }
          if (compFilters.grossAdjPct > 0) {
            console.log(`      Gross adj limit: ${compFilters.grossAdjPct}%`);
          }
        }

        // SUBJECT SALE PRIORITY: If subject sold inside the user's sales date range
        // (falls back to CSP when no range is set), it becomes Comp #1 with 0% adjustment.
        // Added/omitted assessments run windows past the CSP, so the fixed CSP gate dropped them.
        const priorityStart = compFilters.salesDateStart || cspDateRange.start;
        const priorityEnd = compFilters.salesDateEnd || cspDateRange.end;

        // Compare YYYY-MM-DD strings to avoid UTC-midnight day shifts
        const subjectSaleDay = subject.sales_date ? String(subject.sales_date).slice(0, 10) : null;
        const subjectSaleCode = String(subject.sales_nu ?? '').trim();
        const isValidSaleCode = !subjectSaleCode ||
          compFilters.salesCodes?.includes(subjectSaleCode);

        const subjectSoldInCSP = subjectSaleDay &&
          (!priorityStart || subjectSaleDay >= priorityStart) &&
          (!priorityEnd || subjectSaleDay <= priorityEnd) &&
          (subject.sales_price || 0) > 0 &&
          isValidSaleCode;

        let priorityComp = null;
        if (subjectSoldInCSP) {
          priorityComp = {
            ...subject,
            adjustments: [],
            totalAdjustment: 0,
            grossAdjustment: 0,
            grossAdjustmentPercent: 0,
            adjustedPrice: subject.sales_price,
            adjustmentPercent: 0,
            passesTolerance: true,
            isSubjectSale: true,
            rank: 1
          };
        }

        // RANK COMPARABLES: Sort by absolute Net Adj % (closest to 0% is best)
        validComps.sort((a, b) => {
          return Math.abs(a.adjustmentPercent) - Math.abs(b.adjustmentPercent);
        });

        // SELECT TOP 5 (or Top 4 if subject sale exists)
        const maxComps = priorityComp ? 4 : 5;

        // PINNED COMPS: pull user-pinned comps first regardless of metrics/tolerance.
        // These survive any re-evaluation, mode change, or filter tweak.
        const pinnedIdsForSubject = (pinnedComps[subject.id] || []).map(String);
        let pinnedSelected = [];
        if (pinnedIdsForSubject.length > 0) {
          pinnedSelected = pinnedIdsForSubject
            .map(pid => {
              // Look in computed comps first (full adjustments); else fall back to raw eligible sales
              const fromComputed = compsWithAdjustments.find(c => String(c.id) === pid);
              if (fromComputed) return { ...fromComputed, isPinned: true };
              const fromPool = aggregatedSales.find(s => String(s.id) === pid);
              if (!fromPool) return null;
              const { adjustments, totalAdjustment, adjustedPrice, adjustmentPercent } =
                calculateAllAdjustments(subject, fromPool, subjectMapping?.bracket);
              const grossAdjustment = adjustments.reduce((sum, adj) => sum + Math.abs(adj.amount), 0);
              const compBasePrice = fromPool.sales_price || 0;
              const grossAdjustmentPercent = compBasePrice > 0
                ? (grossAdjustment / compBasePrice) * 100
                : 0;
              return {
                ...fromPool,
                adjustments,
                totalAdjustment,
                grossAdjustment,
                grossAdjustmentPercent,
                adjustedPrice,
                adjustmentPercent,
                passesTolerance: true,
                isPinned: true
              };
            })
            .filter(Boolean)
            .slice(0, maxComps); // never exceed slot count
        }

        // Fill remaining slots from valid (math-ranked) comps, excluding any already pinned
        const pinnedIdSet = new Set(pinnedSelected.map(c => String(c.id)));
        const remainingSlots = Math.max(0, maxComps - pinnedSelected.length);
        const fillerComps = validComps
          .filter(c => !pinnedIdSet.has(String(c.id)))
          .slice(0, remainingSlots);

        let topComps = [...pinnedSelected, ...fillerComps];

        // CRITICAL: If a comp has a manual sales override, FULLY recalculate all adjustments
        // based on the overridden sales_price, not the original junk price
        topComps = topComps.map(comp => {
          if (comp._isManualSale) {
            // Recalculate all adjustments using the overridden price
            const recalc = calculateAllAdjustments(subject, comp, subjectMapping?.bracket || null);
            console.log(`🔧 Recalculating adjustments for overridden comp ${comp.property_block}/${comp.property_lot}: sales_price=${comp.sales_price}, condition_adj=${recalc.adjustments.find(a => a.name.includes('Condition'))?.amount || 0}`);
            return {
              ...comp,
              _isManualSale: true,  // Preserve flag for downstream use
              adjustments: recalc.adjustments,
              totalAdjustment: recalc.totalAdjustment,
              adjustedPrice: recalc.adjustedPrice,
              adjustmentPercent: recalc.adjustmentPercent
            };
          }
          return comp;
        });

        // Add subject sale as Comp #1 if it exists
        if (priorityComp) {
          topComps = [priorityComp, ...topComps];
        }

        // Assign ranks
        topComps.forEach((comp, idx) => {
          if (!comp.isSubjectSale) {
            comp.rank = idx + 1;
          }
        });

        // CALCULATE WEIGHTED AVERAGE
        let projectedAssessment = null;
        let confidenceScore = 0;

        if (topComps.length >= 1) {
          // Calculate weights based on closeness to 0% adjustment
          const totalInverseAdjPct = topComps.reduce((sum, comp) => {
            return sum + (1 / (Math.abs(comp.adjustmentPercent) + 1)); // +1 to avoid division by zero
          }, 0);

          topComps.forEach(comp => {
            comp.weight = (1 / (Math.abs(comp.adjustmentPercent) + 1)) / totalInverseAdjPct;
          });

          // Weighted average of adjusted prices
          projectedAssessment = topComps.reduce((sum, comp) => {
            return sum + (comp.adjustedPrice * comp.weight);
          }, 0);

          // Confidence score: 100 for 5 comps with 0% avg adjustment, decreasing from there
          const avgAdjPct = topComps.reduce((sum, c) => sum + Math.abs(c.adjustmentPercent), 0) / topComps.length;
          confidenceScore = Math.max(0, Math.min(100,
            (topComps.length / 5) * 100 - (avgAdjPct * 2)
          ));
        }

        results.push({
          subject,
          comparables: topComps,
          totalFound: matchingComps.length,
          totalValid: validComps.length,
          projectedAssessment: projectedAssessment ? Math.round(projectedAssessment) : null,
          confidenceScore: Math.round(confidenceScore),
          hasSubjectSale: !!priorityComp,
          mappedBracket: subjectMapping?.bracket || null
        });
      }

      // If the user stopped evaluation mid-run, bail out before doing any
      // merging, display, or auto-save. Partial results are intentionally
      // discarded so we don't persist an inconsistent set.
      if (cancelEvaluationRef.current) {
        console.log(`🛑 Evaluation stopped at ${results.length}/${subjects.length} — discarding partial results.`);
        setIsEvaluating(false);
        setEvaluationProgress({ current: 0, total: 0 });
        return;
      }

      // Display results immediately - no DB save during evaluation
      // In keep mode, merge previously set-aside results back into the display
      let mergedResults = results;
      if (evaluationMode === 'keep' && savedEvaluations.length > 0) {
        const newResultIds = new Set(results.map(r => r.subject.id));
        const restoredResults = savedEvaluations
          .filter(e => !newResultIds.has(e.subject_property_id))
          .map(e => {
            // Look up the full property object for this saved evaluation
            const subjectProp = properties.find(p => p.id === e.subject_property_id);
            if (!subjectProp) return null;
            // Reconstruct comparables from saved data (look up full property objects)
            const restoredComps = (e.comparables || []).map(c => {
              const compProp = properties.find(p => p.id === c.property_id);
              return compProp ? {
                ...compProp,
                rank: c.rank,
                adjustedPrice: c.adjustedPrice,
                adjustmentPercent: c.adjustmentPercent,
                adjustments: c.adjustments || [],
              } : {
                id: c.property_id,
                property_composite_key: c.pams_id,
                property_location: c.address,
                rank: c.rank,
                adjustedPrice: c.adjustedPrice,
                adjustmentPercent: c.adjustmentPercent,
                adjustments: c.adjustments || [],
              };
            });
            return {
              subject: subjectProp,
              comparables: restoredComps,
              totalFound: restoredComps.length,
              totalValid: restoredComps.length,
              projectedAssessment: parseFloat(e.projected_assessment) || null,
              confidenceScore: parseFloat(e.confidence_score) || 0,
              hasSubjectSale: false,
              mappedBracket: null,
              _restoredFromSetAside: true
            };
          })
          .filter(Boolean);

        mergedResults = [...restoredResults, ...results];
      }

      setEvaluationResults(mergedResults);
      // Capture the active set BEFORE we clear it so we can decide whether to
      // update-in-place (Keep Saved Results with an already-loaded chip) or
      // detach + spawn a new auto-saved row (Fresh mode, or Keep with nothing
      // loaded yet).
      const prevActiveSetId = activeResultSetId;
      const updateInPlace = evaluationMode === 'keep' && !!prevActiveSetId;
      if (!updateInPlace) {
        setActiveResultSetId(null);
        setActiveResultSetName(null);
      }
      try {
        const totalResidentialCount = properties.filter(p => {
          const bc = parseInt(p.asset_building_class) || 0;
          return bc > 10;
        }).length;
        const scopeSubjects = (results || []).map(r => r.subject);
        if (updateInPlace) {
          // Keep Saved Results + active chip: write the new evaluation back
          // onto the same row instead of creating a new chip. Preserve name.
          const serialized = mergedResults.map(r => ({
            ...r,
            subject: r.subject || null,
            comps: r.comps || []
          }));
          const { error: updateError } = await supabase
            .from('job_cme_result_sets')
            .update({ results: serialized, updated_at: new Date().toISOString() })
            .eq('id', prevActiveSetId);
          if (updateError) throw updateError;
          await loadSavedResultSets();
        } else {
          await autoCreateResultSet(mergedResults, scopeSubjects, totalResidentialCount, effectiveManualProperties);
        }
      } catch (autoErr) {
        console.warn('Auto-save result set after Evaluate failed (non-fatal):', autoErr);
      }
      // Pre-select all non-set-aside rows for set-aside checkbox (all checked by default)
      const allIds = new Set(
        mergedResults
          .filter(r => !setAsideSubjectIds.has(r.subject.id))
          .map(r => r.subject.id)
      );
      setSelectedForSetAside(allIds);
      setIsEvaluating(false);
      setEvaluationProgress({ current: 0, total: 0 });

      // Auto-scroll to results
      requestAnimationFrame(() => {
        if (resultsRef.current) {
          resultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });

    } catch (error) {
      console.error('❌ Error during evaluation:', error);
      console.error('Error stack:', error.stack);
      alert(
        `Evaluation failed!\n\n` +
        `Error: ${error.message}\n\n` +
        `Check the browser console for more details.`
      );
    } finally {
      setIsEvaluating(false);
      setEvaluationProgress({ current: 0, total: 0 });
    }
  };

  // ==================== GET ELIGIBLE SALES ====================
  const getEligibleSales = () => {
    // Use the curated sales pool — respects user's date range, sales codes, and manual overrides
    return salesPoolEntries.filter(e => e._included);
  };

  // ==================== CALCULATE ADJUSTMENTS ====================
  const calculateAllAdjustments = (subject, comp, overrideBracket) => {
    const adjustments = adjustmentGrid.map(adjDef => {
      const amount = calculateAdjustment(subject, comp, adjDef, overrideBracket);
      return {
        name: adjDef.adjustment_name,
        category: adjDef.category,
        amount
      };
    });
    
    const totalAdjustment = adjustments.reduce((sum, adj) => sum + adj.amount, 0);
    const compBasePrice = comp.sales_price || 0;
    const adjustedPrice = compBasePrice + totalAdjustment;

    return {
      adjustments,
      totalAdjustment,
      adjustedPrice,
      adjustmentPercent: compBasePrice > 0 ? (totalAdjustment / compBasePrice) * 100 : 0
    };
  };

  const getPriceBracketIndex = (normPrice, overrideBracket) => {
    // If an override bracket is provided (from mapping), use it
    const effectiveBracket = overrideBracket || compFilters.adjustmentBracket;

    // Check if a specific bracket is selected (not auto)
    if (effectiveBracket && effectiveBracket !== 'auto') {
      const match = effectiveBracket.match(/bracket_(\d+)/);
      if (match) {
        return parseInt(match[1]);
      }
    }

    // Auto mode: determine bracket based on sale price
    if (!normPrice) return 0;
    const bracket = CME_BRACKETS.findIndex(b => normPrice >= b.min && normPrice <= b.max);
    return bracket >= 0 ? bracket : 0;
  };

  // ==================== HELPER: COUNT BRT ITEMS ====================
  const countBRTItems = useCallback((property, categoryCodes) => {
    if (vendorType !== 'BRT' || !property.raw_brt_items) return 0;

    try {
      const items = JSON.parse(property.raw_brt_items);
      return items.filter(item => categoryCodes.includes(item.category)).length;
    } catch {
      return 0;
    }
  }, [vendorType]);

  // ==================== HELPER: READ MICRO VALUE ====================
  const readMicroValue = useCallback((property, fieldName) => {
    if (vendorType !== 'Microsystems') return null;
    return property[fieldName];
  }, [vendorType]);

  const calculateAdjustment = (subject, comp, adjustmentDef, overrideBracket) => {
    if (!subject || !comp || !adjustmentDef) return 0;

    const selectedBracket = overrideBracket || compFilters.adjustmentBracket;
    let adjustmentValue = 0;
    let adjustmentType = adjustmentDef.adjustment_type;

    // Check if using a custom bracket
    if (selectedBracket && selectedBracket.startsWith('custom_')) {
      const customBracket = customBrackets.find(b => b.bracket_id === selectedBracket);
      if (customBracket && customBracket.adjustment_values) {
        const customValue = customBracket.adjustment_values[adjustmentDef.adjustment_id];
        if (customValue) {
          adjustmentValue = customValue.value || 0;
          adjustmentType = customValue.type || adjustmentDef.adjustment_type;
        }
      }
    } else {
      // Use default bracket
      const bracketIndex = getPriceBracketIndex(comp.sales_price, overrideBracket);
      adjustmentValue = adjustmentDef[`bracket_${bracketIndex}`] || 0;

      // Debug first property only
      if (!window._adjDebugLogged && adjustmentDef.adjustment_id === 'living_area') {
        console.log(`📐 Adjustment Debug (${adjustmentDef.adjustment_name}):`);
        console.log(`   - Selected bracket filter: ${compFilters.adjustmentBracket}`);
        console.log(`   - Bracket index: ${bracketIndex}`);
        console.log(`   - Looking for: bracket_${bracketIndex}`);
        console.log(`   - Adjustment value: ${adjustmentValue}`);
        console.log(`   - Adjustment grid entry:`, adjustmentDef);
        window._adjDebugLogged = true;
      }
    }

    if (adjustmentValue === 0) return 0; // No adjustment needed

    // Extract subject and comp values based on adjustment type
    let subjectValue = 0, compValue = 0;

    switch (adjustmentDef.adjustment_id) {
      case 'living_area':
        subjectValue = getAdjustedSFLA(subject);
        compValue = getAdjustedSFLA(comp);
        break;

      case 'bedrooms':
        // Use standardized asset_bedrooms column for both vendors
        subjectValue = subject.asset_bedrooms || 0;
        compValue = comp.asset_bedrooms || 0;
        break;

      case 'bathrooms':
        subjectValue = subject.total_baths_calculated || 0;
        compValue = comp.total_baths_calculated || 0;
        break;

      case 'garage':
        // Use garage_area column and convert to category (0=NONE, 1=ONE CAR, 2=TWO CAR, 3=THREE CAR, 4=MULTI CAR)
        subjectValue = getGarageCategory(subject.garage_area || 0);
        compValue = getGarageCategory(comp.garage_area || 0);
        break;

      case 'det_garage':
        // Use det_garage_area column and convert to category (0=NONE, 1=ONE CAR, 2=TWO CAR, 3=THREE CAR, 4=MULTI CAR)
        subjectValue = getGarageCategory(subject.det_garage_area || 0);
        compValue = getGarageCategory(comp.det_garage_area || 0);
        break;

      case 'basement':
        // Use basement_area column (exists for both BRT and Microsystems)
        subjectValue = subject.basement_area > 0 ? 1 : 0;
        compValue = comp.basement_area > 0 ? 1 : 0;
        break;

      case 'finished_basement':
        // Use fin_basement_area column. Suppress when basement is configured
        // as 'living' (i.e., already inside SFLA) — counting it again here
        // double-dips the size-normalized math.
        subjectValue = (!treatedAsLivingInSFLA(subject) && subject.fin_basement_area > 0) ? 1 : 0;
        compValue = (!treatedAsLivingInSFLA(comp) && comp.fin_basement_area > 0) ? 1 : 0;
        break;

      case 'deck':
        // Use deck_area column (exists for both vendors)
        subjectValue = subject.deck_area > 0 ? 1 : 0;
        compValue = comp.deck_area > 0 ? 1 : 0;
        break;

      case 'patio':
        // Use patio_area column
        subjectValue = subject.patio_area > 0 ? 1 : 0;
        compValue = comp.patio_area > 0 ? 1 : 0;
        break;

      case 'pool':
        // Use pool_area column
        subjectValue = subject.pool_area > 0 ? 1 : 0;
        compValue = comp.pool_area > 0 ? 1 : 0;
        break;

      case 'open_porch':
        // Use open_porch_area column
        subjectValue = subject.open_porch_area > 0 ? 1 : 0;
        compValue = comp.open_porch_area > 0 ? 1 : 0;
        break;

      case 'enclosed_porch':
        // Use enclosed_porch_area column
        subjectValue = subject.enclosed_porch_area > 0 ? 1 : 0;
        compValue = comp.enclosed_porch_area > 0 ? 1 : 0;
        break;

      case 'pole_barn':
        // For per_sqft / count, use real area so the rate is multiplied by the
        // actual square footage. Otherwise binary presence. See Bug 2 (Bethlehem).
        if (adjustmentType === 'per_sqft' || adjustmentType === 'count') {
          subjectValue = subject.pole_barn_area || 0;
          compValue = comp.pole_barn_area || 0;
        } else {
          subjectValue = subject.pole_barn_area > 0 ? 1 : 0;
          compValue = comp.pole_barn_area > 0 ? 1 : 0;
        }
        break;

      case 'lot_size_ff':
        subjectValue = subject.asset_lot_frontage || 0;
        compValue = comp.asset_lot_frontage || 0;
        break;

      case 'lot_size_sf':
        subjectValue = subject.market_manual_lot_sf || subject.asset_lot_sf || 0;
        compValue = comp.market_manual_lot_sf || comp.asset_lot_sf || 0;
        break;

      case 'lot_size_acre':
        // Farm properties: use farm_combined_lot_acre when farm sales mode is ON
        // Otherwise use the individual card's asset_lot_acre
        if (compFilters?.farmSalesMode) {
          // Farm mode ON: use the pre-calculated combined 3A+3B acreage, fall back to market_manual_lot_acre if not available
          subjectValue = subject.farm_combined_lot_acre || subject.market_manual_lot_acre || subject.asset_lot_acre || 0;
          compValue = comp.farm_combined_lot_acre || comp.market_manual_lot_acre || comp.asset_lot_acre || 0;
        } else {
          // Farm mode OFF: use the individual card's acreage only
          subjectValue = subject.market_manual_lot_acre || subject.asset_lot_acre || 0;
          compValue = comp.market_manual_lot_acre || comp.asset_lot_acre || 0;
        }
        break;

      case 'year_built':
        subjectValue = subject.asset_year_built || 0;
        compValue = comp.asset_year_built || 0;
        break;

      case 'exterior_condition':
        // Check if using NCOVR override method
        const conditionMethod = jobData?.attribute_condition_config?.conditionHandlingMethod;
        let subjectExtCondName, compExtCondName;

        if (conditionMethod === 'ncovr_override') {
          // Use Net Condition percentages to determine condition
          subjectExtCondName = mapNCOVRToConditionName(subject.net_condition_pct);
          compExtCondName = mapNCOVRToConditionName(comp.net_condition_pct);

          console.log(`🎯 Net Condition Method: Subject ${subject.property_block}/${subject.property_lot} NETCOND=${subject.net_condition_pct} → ${subjectExtCondName}`);
          console.log(`🎯 Net Condition Method: Comp ${comp.property_block}/${comp.property_lot} NETCOND=${comp.net_condition_pct} → ${compExtCondName}`);
        } else {
          // Use standard condition codes
          subjectExtCondName = interpretCodes.getExteriorConditionName(subject, codeDefinitions, vendorType);
          compExtCondName = interpretCodes.getExteriorConditionName(comp, codeDefinitions, vendorType);

          // Fallback for Microsystems if code definitions not loaded: use simple mapping
          if (!subjectExtCondName && vendorType === 'Microsystems') {
            subjectExtCondName = translateConditionCode(subject.asset_ext_cond);
          }
          if (!compExtCondName && vendorType === 'Microsystems') {
            compExtCondName = translateConditionCode(comp.asset_ext_cond);
          }
        }

        subjectValue = getConditionRank(subjectExtCondName, 'exterior');
        compValue = getConditionRank(compExtCondName, 'exterior');
        break;

      case 'interior_condition':
        // Check if using NCOVR override method
        const intConditionMethod = jobData?.attribute_condition_config?.conditionHandlingMethod;
        let subjectIntCondName, compIntCondName;

        if (intConditionMethod === 'ncovr_override') {
          // Use Net Condition percentages to determine condition
          subjectIntCondName = mapNCOVRToConditionName(subject.net_condition_pct);
          compIntCondName = mapNCOVRToConditionName(comp.net_condition_pct);

          console.log(`🎯 Net Condition Method (Interior): Subject ${subject.property_block}/${subject.property_lot} NETCOND=${subject.net_condition_pct} → ${subjectIntCondName}`);
          console.log(`🎯 Net Condition Method (Interior): Comp ${comp.property_block}/${comp.property_lot} NETCOND=${comp.net_condition_pct} → ${compIntCondName}`);
        } else {
          // Use standard condition codes
          subjectIntCondName = interpretCodes.getInteriorConditionName(subject, codeDefinitions, vendorType);
          compIntCondName = interpretCodes.getInteriorConditionName(comp, codeDefinitions, vendorType);

          // Fallback for Microsystems if code definitions not loaded: use simple mapping
          if (!subjectIntCondName && vendorType === 'Microsystems') {
            subjectIntCondName = translateConditionCode(subject.asset_int_cond);
          }
          if (!compIntCondName && vendorType === 'Microsystems') {
            compIntCondName = translateConditionCode(comp.asset_int_cond);
          }
        }

        subjectValue = getConditionRank(subjectIntCondName, 'interior');
        compValue = getConditionRank(compIntCondName, 'interior');
        break;

      case 'fireplaces':
        subjectValue = subject.fireplace_count || subject.asset_fireplaces || 0;
        compValue = comp.fireplace_count || comp.asset_fireplaces || 0;
        break;

      case 'ac':
        // AC is a boolean (YES/NO) adjustment based on ac_area > 0
        subjectValue = (subject.ac_area && subject.ac_area > 0) ? 1 : 0;
        compValue = (comp.ac_area && comp.ac_area > 0) ? 1 : 0;
        break;

      case 'barn':
        // For per_sqft / count, use real area so the rate is multiplied by the
        // actual square footage. Otherwise binary presence (matches legacy flat
        // adjustment behavior). See Bug 2 (Bethlehem pole barn $15 issue).
        if (adjustmentType === 'per_sqft' || adjustmentType === 'count') {
          subjectValue = subject.barn_area || 0;
          compValue = comp.barn_area || 0;
        } else {
          subjectValue = (subject.barn_area && subject.barn_area > 0) ? 1 : 0;
          compValue = (comp.barn_area && comp.barn_area > 0) ? 1 : 0;
        }
        break;

      case 'stable':
        if (adjustmentType === 'per_sqft' || adjustmentType === 'count') {
          subjectValue = subject.stable_area || 0;
          compValue = comp.stable_area || 0;
        } else {
          subjectValue = (subject.stable_area && subject.stable_area > 0) ? 1 : 0;
          compValue = (comp.stable_area && comp.stable_area > 0) ? 1 : 0;
        }
        break;

      default:
        // Handle dynamic adjustments (detached items, miscellaneous, land adjustments)
        // CNET APPROACH: Check raw code columns at runtime against saved configuration
        if (adjustmentDef.adjustment_id.startsWith('barn_') ||
            adjustmentDef.adjustment_id.startsWith('pole_barn_') ||
            adjustmentDef.adjustment_id.startsWith('stable_') ||
            adjustmentDef.adjustment_id.startsWith('miscellaneous_') ||
            adjustmentDef.adjustment_id.startsWith('land_positive_') ||
            adjustmentDef.adjustment_id.startsWith('land_negative_')) {

          const code = adjustmentDef.adjustment_id.replace(/^(barn|pole_barn|stable|miscellaneous|land_positive|land_negative)_/, '');

          // Helper: Check if code exists in property's raw code columns
          const hasCode = (property) => {
            // Normalize function for code comparison
            const normalizeCode = (c) => String(c).trim().replace(/^0+/, '').toUpperCase() || '0';
            const targetCode = normalizeCode(code);

            if (vendorType === 'Microsystems') {
              // MICROSYSTEMS COLUMN MAPPING:
              // - Detached items (barn, pole_barn, stable) → detached_item_code1-4, detachedbuilding1-4
              // - Miscellaneous items → misc_item_1-3
              // - Land positive/negative → overall_adj_reason1-4

              if (adjustmentDef.adjustment_id.startsWith('barn_') ||
                  adjustmentDef.adjustment_id.startsWith('pole_barn_') ||
                  adjustmentDef.adjustment_id.startsWith('stable_')) {
                // Detached items: check detached_item_code1-4, detachedbuilding1-4
                for (let i = 1; i <= 4; i++) {
                  const itemCode = property[`detached_item_code${i}`];
                  if (itemCode && normalizeCode(itemCode) === targetCode) {
                    return true;
                  }
                }
                for (let i = 1; i <= 4; i++) {
                  const buildingCode = property[`detachedbuilding${i}`];
                  if (buildingCode && normalizeCode(buildingCode) === targetCode) {
                    return true;
                  }
                }
              }
              else if (adjustmentDef.adjustment_id.startsWith('miscellaneous_')) {
                // Miscellaneous items: check misc_item_1-3 ONLY
                for (let i = 1; i <= 3; i++) {
                  const miscCode = property[`misc_item_${i}`];
                  if (miscCode && normalizeCode(miscCode) === targetCode) {
                    return true;
                  }
                }
              }
              else if (adjustmentDef.adjustment_id.startsWith('land_positive_') ||
                       adjustmentDef.adjustment_id.startsWith('land_negative_')) {
                // Land adjustments: check overall_adj_reason1-4
                for (let i = 1; i <= 4; i++) {
                  const reasonCode = property[`overall_adj_reason${i}`];
                  if (reasonCode && normalizeCode(reasonCode) === targetCode) {
                    return true;
                  }
                }
              }
            } else {
              // BRT COLUMN MAPPING:
              // - Detached items (barn, pole_barn, stable) → detachedcode_1-11
              // - Miscellaneous items → misc_1_brt through misc_5_brt
              // - Positive Land adjustments → landffcond_1-6 + landurcond_1-6
              // - Negative Land adjustments → landffinfl_1-6 + landurinfl_1-6

              if (adjustmentDef.adjustment_id.startsWith('land_positive_')) {
                // Positive land: check landffcond_1-6 and landurcond_1-6
                for (let i = 1; i <= 6; i++) {
                  const ffcondCode = property[`landffcond_${i}`];
                  if (ffcondCode && normalizeCode(ffcondCode) === targetCode) {
                    return true;
                  }
                  const urcondCode = property[`landurcond_${i}`];
                  if (urcondCode && normalizeCode(urcondCode) === targetCode) {
                    return true;
                  }
                }
              }
              else if (adjustmentDef.adjustment_id.startsWith('land_negative_')) {
                // Negative land: check landffinfl_1-6 and landurinfl_1-6
                for (let i = 1; i <= 6; i++) {
                  const ffinflCode = property[`landffinfl_${i}`];
                  if (ffinflCode && normalizeCode(ffinflCode) === targetCode) {
                    return true;
                  }
                  const urinflCode = property[`landurinfl_${i}`];
                  if (urinflCode && normalizeCode(urinflCode) === targetCode) {
                    return true;
                  }
                }
              }
              else if (adjustmentDef.adjustment_id.startsWith('miscellaneous_')) {
                // BRT Miscellaneous: check misc_1_brt through misc_5_brt
                for (let i = 1; i <= 5; i++) {
                  const miscCode = property[`misc_${i}_brt`];
                  if (miscCode && normalizeCode(miscCode) === targetCode) {
                    return true;
                  }
                }
              }
              else if (adjustmentDef.adjustment_id.startsWith('barn_') ||
                       adjustmentDef.adjustment_id.startsWith('pole_barn_') ||
                       adjustmentDef.adjustment_id.startsWith('stable_')) {
                // BRT Detached items: check detachedcode_1-11
                for (let i = 1; i <= 11; i++) {
                  const detachedCode = property[`detachedcode_${i}`];
                  if (detachedCode && normalizeCode(detachedCode) === targetCode) {
                    return true;
                  }
                }
              }
            }
            return false;
          };

          // Helper: Get miscellaneous count for BRT (returns actual count, not just 0/1)
          const getMiscCount = (property) => {
            if (vendorType !== 'BRT') return hasCode(property) ? 1 : 0;
            const normalizeCode = (c) => String(c).trim().replace(/^0+/, '').toUpperCase() || '0';
            const targetCode = normalizeCode(code);

            for (let i = 1; i <= 5; i++) {
              const miscCode = property[`misc_${i}_brt`];
              if (miscCode && normalizeCode(miscCode) === targetCode) {
                return parseInt(property[`miscnum_${i}`], 10) || 1; // Default to 1 if count is missing
              }
            }
            return 0;
          };

          // Helper: Get condition multiplier for detached items based on depreciation/NC value
          const getConditionMultiplier = (property) => {
            const normalizeCode = (c) => String(c).trim().replace(/^0+/, '').toUpperCase() || '0';
            const targetCode = normalizeCode(code);
            let deprValue = null;

            if (vendorType === 'BRT') {
              // BRT: Find the detachedcode match and get its DETACHEDNC value
              for (let i = 1; i <= 11; i++) {
                const detachedCode = property[`detachedcode_${i}`];
                if (detachedCode && normalizeCode(detachedCode) === targetCode) {
                  deprValue = parseFloat(property[`detachednc_${i}`]) || null;
                  break;
                }
              }
            } else {
              // Microsystems: Check detached_item_code1-4 and detachedbuilding1-4
              // Use average of physical, functional, and locational depreciation
              for (let i = 1; i <= 4; i++) {
                const itemCode = property[`detached_item_code${i}`];
                if (itemCode && normalizeCode(itemCode) === targetCode) {
                  const physical = parseFloat(property[`physical_depr${i}`]) || 0;
                  const functional = parseFloat(property[`functional_depr${i}`]) || 0;
                  const locational = parseFloat(property[`locationl_depr${i}`]) || 0;
                  const validValues = [physical, functional, locational].filter(v => v > 0);
                  deprValue = validValues.length > 0 ? validValues.reduce((a, b) => a + b, 0) / validValues.length : null;
                  break;
                }
              }
              if (deprValue === null) {
                for (let i = 1; i <= 4; i++) {
                  const buildingCode = property[`detachedbuilding${i}`];
                  if (buildingCode && normalizeCode(buildingCode) === targetCode) {
                    const physical = parseFloat(property[`pysical${i}`]) || 0;
                    const functional = parseFloat(property[`functional${i}`]) || 0;
                    const locational = parseFloat(property[`location_economic${i}`]) || 0;
                    const validValues = [physical, functional, locational].filter(v => v > 0);
                    deprValue = validValues.length > 0 ? validValues.reduce((a, b) => a + b, 0) / validValues.length : null;
                    break;
                  }
                }
              }
            }

            // If no depreciation value found, use standard multiplier
            if (deprValue === null) return detachedConditionMultipliers.standard_multiplier;

            // Apply threshold logic
            if (deprValue <= detachedConditionMultipliers.poor_threshold) {
              return detachedConditionMultipliers.poor_multiplier;
            } else if (deprValue >= detachedConditionMultipliers.excellent_threshold) {
              return detachedConditionMultipliers.excellent_multiplier;
            } else {
              return detachedConditionMultipliers.standard_multiplier;
            }
          };

          // Use count-based values for BRT miscellaneous items
          if (adjustmentDef.adjustment_id.startsWith('miscellaneous_') && vendorType === 'BRT') {
            subjectValue = getMiscCount(subject);
            compValue = getMiscCount(comp);
          } else {
            subjectValue = hasCode(subject) ? 1 : 0;
            compValue = hasCode(comp) ? 1 : 0;
          }

          // For per_sqft or count adjustments on detached items, use actual area/count values instead of binary
          if ((adjustmentDef.adjustment_id.startsWith('barn_') ||
               adjustmentDef.adjustment_id.startsWith('pole_barn_') ||
               adjustmentDef.adjustment_id.startsWith('stable_')) &&
              (adjustmentType === 'per_sqft' || adjustmentType === 'count')) {
            // Map adjustment ID to area column
            if (adjustmentDef.adjustment_id.startsWith('pole_barn_')) {
              subjectValue = subject.pole_barn_area || 0;
              compValue = comp.pole_barn_area || 0;
            } else if (adjustmentDef.adjustment_id.startsWith('barn_')) {
              subjectValue = subject.barn_area || 0;
              compValue = comp.barn_area || 0;
            } else if (adjustmentDef.adjustment_id.startsWith('stable_')) {
              subjectValue = subject.stable_area || 0;
              compValue = comp.stable_area || 0;
            }
          }

          // For detached items (barn, pole_barn, stable), store condition multipliers for later use
          let subjectConditionMultiplier = 1.0;
          let compConditionMultiplier = 1.0;
          if (adjustmentDef.adjustment_id.startsWith('barn_') ||
              adjustmentDef.adjustment_id.startsWith('pole_barn_') ||
              adjustmentDef.adjustment_id.startsWith('stable_')) {
            if (subjectValue > 0) subjectConditionMultiplier = getConditionMultiplier(subject);
            if (compValue > 0) compConditionMultiplier = getConditionMultiplier(comp);
          }

          // Calculate adjustment with condition multipliers for detached items
          // Only apply early return for flat/percent adjustments; per_sqft/count need to fall through
          if ((adjustmentDef.adjustment_id.startsWith('barn_') ||
               adjustmentDef.adjustment_id.startsWith('pole_barn_') ||
               adjustmentDef.adjustment_id.startsWith('stable_')) &&
              (adjustmentType === 'flat' || adjustmentType === 'percent') &&
              (subjectValue !== compValue)) {
            // Apply condition-adjusted calculation
            const subjectAdjustedValue = subjectValue * subjectConditionMultiplier;
            const compAdjustedValue = compValue * compConditionMultiplier;
            const adjustedDifference = subjectAdjustedValue - compAdjustedValue;

            // Return the condition-adjusted flat adjustment
            return adjustedDifference > 0 ? adjustmentValue * subjectConditionMultiplier :
                   (adjustedDifference < 0 ? -adjustmentValue * compConditionMultiplier : 0);
          }
        } else {
          return 0; // Unknown attribute
        }
        break;
    }

    const difference = subjectValue - compValue;

    // Apply adjustment based on type
    // Rule: Subject Better = ADD to comp price; Comp Better = SUBTRACT from comp price
    switch (adjustmentType) {
      case 'flat':
        // Flat adjustments handle lot sizes (multiply by difference) AND boolean items (binary yes/no)
        // Check if this is a lot size adjustment that should multiply by difference
        if (adjustmentDef.adjustment_id.includes('lot_size')) {
          // Lot size: multiply difference by rate per unit
          return difference * adjustmentValue;
        }
        // Garage adjustments use category counts (0=NONE, 1=ONE CAR, 2=TWO CAR, etc.)
        // Should multiply by the difference in categories
        else if (adjustmentDef.adjustment_id === 'garage' || adjustmentDef.adjustment_id === 'det_garage') {
          // Category count adjustment: multiply difference by $ per category
          return difference * adjustmentValue;
        }
        else {
          // Boolean amenities (including land adjustments): binary adjustment (has it or doesn't)
          // For negative land items like "Busy Rd", user should enter negative value in grid (e.g., -5000)
          // This way: Subject has it, comp doesn't → difference=1 → 1 * -5000 = -5000 (comp adjusted down)
          return difference > 0 ? adjustmentValue : (difference < 0 ? -adjustmentValue : 0);
        }

      case 'per_sqft':
        return difference * adjustmentValue;

      case 'count':
        // Count adjustment: multiply difference by $ per count (e.g., $5,000 per bedroom)
        return difference * adjustmentValue;

      case 'percent':
        // Percent adjustment based on comp sale price
        // Positive difference (subject better) = add to comp price (e.g., +2 steps = +20%)
        // Negative difference (comp better) = subtract from comp price (e.g., -2 steps = -20%)
        // Use full difference for tiered adjustments (e.g., EXCELLENT is 2 steps from AVERAGE)
        return (comp.sales_price || 0) * (adjustmentValue / 100) * difference;

      default:
        return 0;
    }
  };

  // Helper: Translate single-letter condition codes to full names
  const translateConditionCode = (code) => {
    if (!code) return null;
    const normalized = code.trim().toUpperCase();

    // Standard condition code mappings (vendor-agnostic)
    const conditionMap = {
      'E': 'EXCELLENT',
      'G': 'GOOD',
      'A': 'AVERAGE',
      'F': 'FAIR',
      'P': 'POOR'
    };

    return conditionMap[normalized] || null;
  };

  // Helper: Map NCOVR percentage to Franklin condition name
  const mapNCOVRToConditionName = (ncovr_pct) => {
    if (!ncovr_pct && ncovr_pct !== 0) return null;

    const pct = parseFloat(ncovr_pct);
    if (isNaN(pct)) return null;

    // Franklin NCOVR scale (stored as 0.00-1.00 decimal)
    if (pct >= 0.86) return 'EXCELLENT';
    if (pct >= 0.71) return 'GOOD';
    if (pct >= 0.56) return 'AVERAGE';
    if (pct >= 0.41) return 'FAIR';
    if (pct >= 0.26) return 'POOR';
    if (pct >= 0.01) return 'DILAPIDATED';

    return null;
  };

  // Helper: Get numeric rank for condition codes based on user configuration
  const getConditionRank = (conditionName, configType) => {
    // Handle null/undefined/empty condition name
    if (!conditionName || conditionName.trim() === '') {
      console.warn(`⚠️  No condition name provided for ${configType}, defaulting to baseline (0)`);
      return 0; // No condition name, default to baseline
    }

    // Check if attribute condition config exists
    const conditionConfig = jobData?.attribute_condition_config;
    if (!conditionConfig || !conditionConfig[configType]) {
      console.error(`⚠️  Condition configuration not found for ${configType}. Please configure in Market Analysis → Attribute Cards.`);
      return 0; // Return baseline instead of throwing error to prevent evaluation from breaking
    }

    const config = conditionConfig[configType];
    let code = conditionName.toUpperCase().trim();

    // Check if this condition has an equivalent - redirect to equivalent for ranking
    const equivalents = conditionConfig?.conditionEquivalents || {};
    if (equivalents[code]) {
      code = equivalents[code].toUpperCase().trim();
      console.log(`   🔄 Condition equivalent: ${conditionName.toUpperCase()} → ${code}`);
    }

    const baseline = config.baseline?.toUpperCase().trim();
    const betterCodes = (config.better || []).map(c => c.toUpperCase().trim());
    const worseCodes = (config.worse || []).map(c => c.toUpperCase().trim());

    // DEBUG: Log the config being used
    console.log(`🔍 getConditionRank DEBUG for ${configType}:`, {
      inputCode: code,
      baseline,
      betterCodes,
      worseCodes,
      configSavedAt: conditionConfig.savedAt
    });

    // Rank based on configuration:
    // Better codes = positive rank (higher is better)
    // Baseline = 0
    // Worse codes = negative rank (lower is worse)

    let rank = 0;
    if (code === baseline) {
      rank = 0; // Baseline
    } else if (betterCodes.includes(code)) {
      // Better codes get positive ranks based on their position
      // First better code = +1, second = +2, etc.
      const index = betterCodes.indexOf(code);
      rank = (index + 1);
    } else if (worseCodes.includes(code)) {
      // Worse codes get negative ranks based on their position
      // First worse code = -1, second = -2, etc.
      const index = worseCodes.indexOf(code);
      rank = -(index + 1);
    } else {
      // Unknown code - default to baseline
      console.warn(`⚠️  Unknown condition code "${code}" for ${configType}, defaulting to baseline`);
      rank = 0;
    }

    console.log(`   → ${code} = rank ${rank}`);
    return rank;
  };

  // ==================== CREATE UPDATE EXPORT ====================
  const handleCreateUpdate = (successfulResults) => {
    if (!successfulResults || successfulResults.length === 0) return;

    const rows = successfulResults.map(r => {
      const subject = r.subject;
      const newTotal = Math.round((r.projectedAssessment || 0) / 100) * 100; // Round to nearest hundred
      const currentLand = subject.values_cama_land || subject.values_mod_land || 0;
      const improvementOverride = newTotal - currentLand;

      return {
        'Block': subject.property_block || '',
        'Lot': subject.property_lot || '',
        'Qualifier': subject.property_qualifier || '',
        'Location': subject.property_location || '',
        'Current Total': subject.values_mod_total || subject.values_cama_total || 0,
        'Current Land': currentLand,
        'New Total (Rounded)': newTotal,
        'Improvement Override': improvementOverride
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const range = XLSX.utils.decode_range(worksheet['!ref']);

    // Format block/lot as text to preserve trailing zeros
    for (let R = 1; R <= range.e.r; R++) {
      const blockCell = worksheet[XLSX.utils.encode_cell({ r: R, c: 0 })];
      const lotCell = worksheet[XLSX.utils.encode_cell({ r: R, c: 1 })];
      if (blockCell) { blockCell.t = 's'; blockCell.v = String(blockCell.v); }
      if (lotCell) { lotCell.t = 's'; lotCell.v = String(lotCell.v); }
    }

    // Set number formats for currency columns
    for (let R = 1; R <= range.e.r; R++) {
      for (let C = 4; C <= 7; C++) {
        const cell = worksheet[XLSX.utils.encode_cell({ r: R, c: C })];
        if (cell) cell.z = '$#,##0';
      }
    }

    worksheet['!cols'] = [
      { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 30 },
      { wch: 15 }, { wch: 15 }, { wch: 18 }, { wch: 20 }
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'CME Update');
    XLSX.writeFile(workbook, `CME_Update_${jobData.job_name}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // ==================== BUILD FINAL ROSTER ====================
  const handleBuildFinalRoster = (successfulResults, skippedResults) => {
    if (!successfulResults || successfulResults.length === 0) return;

    const rows = successfulResults.map(r => {
      const subject = r.subject;
      const comps = r.comparables || [];
      const newTotal = Math.round((r.projectedAssessment || 0) / 100) * 100;
      const currentTotal = subject.values_mod_total || subject.values_cama_total || 0;
      const currentLand = subject.values_cama_land || subject.values_mod_land || 0;
      const currentImpr = currentTotal - currentLand;
      const adjustedPrices = comps.map(c => c.adjustedPrice || 0).filter(p => p > 0);
      const minAdjusted = adjustedPrices.length > 0 ? Math.min(...adjustedPrices) : 0;
      const maxAdjusted = adjustedPrices.length > 0 ? Math.max(...adjustedPrices) : 0;

      const row = {
        'Block': subject.property_block || '',
        'Lot': subject.property_lot || '',
        'Qualifier': subject.property_qualifier || '',
        'Location': subject.property_location || '',
        'Owner': subject.owner_name || '',
        'VCS': subject.property_vcs || '',
        'Type/Use': subject.asset_type_use || '',
        'Building Class': subject.asset_building_class || '',
        'Style': subject.asset_design_style || '',
        'Year Built': subject.asset_year_built || '',
        'SFLA': getAdjustedSFLA(subject) || 0,
        'Lot Size (SF)': subject.market_manual_lot_sf || subject.asset_lot_sf || 0,
        'Current Land': currentLand,
        'Current Impr': currentImpr,
        'Current Total': currentTotal,
        'Proposed Value': newTotal,
        'Improvement Override': newTotal - currentLand,
        'Delta %': currentTotal > 0 ? ((newTotal - currentTotal) / currentTotal) : 0,
        'Confidence': r.confidenceScore || 0,
        '# Comps': comps.length,
        'Min Adjusted': minAdjusted,
        'Max Adjusted': maxAdjusted
      };

      // Add per-comp columns
      comps.forEach((comp, idx) => {
        const compNum = idx + 1;
        row[`Comp ${compNum} BLQ`] = `${comp.property_block}/${comp.property_lot}${comp.property_qualifier && comp.property_qualifier !== 'NONE' ? '/' + comp.property_qualifier : ''}`;
        row[`Comp ${compNum} Sale Price`] = comp.sales_price || 0;
        row[`Comp ${compNum} Adjusted`] = Math.round(comp.adjustedPrice || 0);
        row[`Comp ${compNum} Net Adj %`] = comp.adjustmentPercent ? (comp.adjustmentPercent / 100) : 0;
      });

      return row;
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const range = XLSX.utils.decode_range(worksheet['!ref']);

    // Format block/lot as text to preserve trailing zeros
    for (let R = 1; R <= range.e.r; R++) {
      const blockCell = worksheet[XLSX.utils.encode_cell({ r: R, c: 0 })];
      const lotCell = worksheet[XLSX.utils.encode_cell({ r: R, c: 1 })];
      if (blockCell) { blockCell.t = 's'; blockCell.v = String(blockCell.v); }
      if (lotCell) { lotCell.t = 's'; lotCell.v = String(lotCell.v); }
    }

    // Set column widths
    const colCount = range.e.c + 1;
    worksheet['!cols'] = Array(colCount).fill({ wch: 14 });
    worksheet['!cols'][3] = { wch: 30 }; // Location
    worksheet['!cols'][4] = { wch: 20 }; // Owner

    // Header styling
    const headers = Object.keys(rows[0] || {});
    headers.forEach((header, idx) => {
      const cellRef = XLSX.utils.encode_cell({ r: 0, c: idx });
      if (worksheet[cellRef]) {
        worksheet[cellRef].s = { font: { bold: true }, fill: { fgColor: { rgb: 'E2E8F0' } } };
      }
    });

    // Number formats for data rows
    for (let R = 1; R <= range.e.r; R++) {
      headers.forEach((header, C) => {
        const cell = worksheet[XLSX.utils.encode_cell({ r: R, c: C })];
        if (!cell) return;
        if (['Current Land', 'Current Impr', 'Current Total', 'Proposed Value', 'Improvement Override', 'Min Adjusted', 'Max Adjusted'].includes(header) || header.includes('Sale Price') || header.includes('Adjusted')) {
          cell.z = '$#,##0';
        }
        if (header === 'Delta %' || header.includes('Net Adj %')) {
          cell.z = '0.00%';
        }
      });
    }

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'CME Final Roster');

    // Add skipped properties sheet if any
    if (skippedResults && skippedResults.length > 0) {
      const skippedRows = skippedResults.map(r => ({
        'Block': r.subject.property_block || '',
        'Lot': r.subject.property_lot || '',
        'Qualifier': r.subject.property_qualifier || '',
        'Location': r.subject.property_location || '',
        'VCS': r.subject.property_vcs || '',
        'Type/Use': r.subject.asset_type_use || '',
        'Current Total': r.subject.values_mod_total || r.subject.values_cama_total || 0,
        'Comps Found': r.comparables.length,
        'Reason': r.comparables.length === 0 ? 'No comparables found' : `Only ${r.comparables.length} comp(s)`
      }));
      const skippedWs = XLSX.utils.json_to_sheet(skippedRows);
      skippedWs['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 30 }, { wch: 10 }, { wch: 10 }, { wch: 15 }, { wch: 12 }, { wch: 25 }];
      XLSX.utils.book_append_sheet(workbook, skippedWs, 'Skipped Properties');
    }

    XLSX.writeFile(workbook, `CME_Final_Roster_${jobData.job_name}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // ==================== RENDER ====================
  const subTabs = [
    { id: 'adjustments', label: 'Adjustments', icon: Sliders },
    { id: 'sales-pool', label: `Sales Pool (${includedSalesCount})`, icon: List },
    { id: 'search', label: 'Search & Results', icon: Search },
    { id: 'detailed', label: 'Detailed', icon: FileText },
    { id: 'summary', label: 'Summary', icon: BarChart3 },
    { id: 'vacant-land', label: 'Vacant Land Evaluation', icon: FileText },
    { id: 'manage-result-sets', label: 'Manage Result Sets', icon: Archive }
  ];

  return (
    <div className="sales-comparison-cme">
      {/* Nested Tab Navigation */}
      <div className="mb-6 border-b border-gray-200">
        <nav className="-mb-px flex space-x-8">
          {subTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveSubTab(tab.id)}
                className={`
                  whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm inline-flex items-center gap-2
                  ${isActive
                    ? 'border-blue-500 text-blue-600'
                    : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }
                `}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab Content */}
      <div className="tab-content">
        {/* ADJUSTMENTS TAB */}
        {activeSubTab === 'adjustments' && (
          <AdjustmentsTab
            jobData={jobData}
            properties={properties}
            adjustmentGrid={adjustmentGrid}
            cspDateRange={cspDateRange}
            tenantConfig={tenantConfig}
          />
        )}

        {/* SALES POOL TAB */}
        {activeSubTab === 'sales-pool' && (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-semibold text-gray-900">
                  Sales Pool
                  <span className="ml-2 text-sm font-normal text-gray-500">
                    {includedSalesCount} of {(compFilters.salesDateStart || compFilters.salesDateEnd)
                      ? salesPoolEntries.filter(p => p._inDateRange).length
                      : allSalesCandidates.length} sales included
                  </span>
                </h3>

                {/* Override Set Controls */}
                <div className="flex items-center gap-2">
                  {vendorType === 'BRT' && (
                    <button
                      onClick={() => setShowMaskedModal(true)}
                      className="px-3 py-1.5 text-sm font-medium bg-amber-100 text-amber-800 rounded hover:bg-amber-200 border border-amber-300"
                      title="Scan BRT prior sales for masked good sales overwritten by later junk transactions (uses the pool date window)"
                    >
                      Scan Masked Sales
                    </button>
                  )}
                  {vendorType === 'Microsystems' && (
                    <button
                      onClick={() => setShowManualSalesModal(true)}
                      className="px-3 py-1.5 text-sm font-medium bg-amber-100 text-amber-800 rounded hover:bg-amber-200 border border-amber-300"
                      title="Manually enter historical sales to unmask junk transactions or fill missing data"
                    >
                      Add Manual Sale
                    </button>
                  )}
                  <button
                    onClick={handleSavePoolOverrideSet}
                    className="px-3 py-1.5 text-sm font-medium bg-blue-500 text-white rounded hover:bg-blue-600"
                    title="Save current pool overrides (includes/excludes) to a named set"
                  >
                    Save Overrides
                  </button>

                  {savedPoolOverrideSets.length > 0 && (
                    <select
                      onChange={(e) => {
                        if (e.target.value) {
                          handleLoadPoolOverrideSet(e.target.value);
                          e.target.value = '';
                        }
                      }}
                      className="px-2 py-1.5 text-sm border border-gray-300 rounded bg-white hover:bg-gray-50"
                      defaultValue=""
                    >
                      <option value="">Load saved overrides...</option>
                      {savedPoolOverrideSets.map(set => (
                        <option key={set.id} value={set.id}>{set.name}</option>
                      ))}
                    </select>
                  )}

                  {savedPoolOverrideSets.length > 0 && (
                    <div className="border-l border-gray-300 pl-2">
                      {savedPoolOverrideSets.map(set => (
                        <button
                          key={set.id}
                          onClick={() => handleDeletePoolOverrideSet(set.id, set.name)}
                          className="ml-1 px-2 py-1 text-xs text-red-600 bg-red-50 border border-red-300 rounded hover:bg-red-100"
                          title={`Delete override set: ${set.name}`}
                        >
                          ✕ {set.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Analytics Sections */}
              <div className="mb-4 space-y-1">
                {/* VCS Analysis */}
                <div className="border rounded bg-white">
                  <button onClick={() => setPoolAnalyticsExpanded(prev => ({ ...prev, vcs: !prev.vcs }))} className="w-full px-3 py-2 flex items-center justify-between hover:bg-gray-50 text-sm">
                    <span className="font-medium text-gray-900">VCS Analysis</span>
                    {poolAnalyticsExpanded.vcs ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                  {poolAnalyticsExpanded.vcs && (
                    <div className="px-3 pb-3 overflow-x-auto">
                      <table className="min-w-full text-xs">
                        <thead><tr className="border-b">
                          <th className="text-left py-1.5 px-2">VCS</th>
                          <th className="text-right py-1.5 px-2"># Sales</th>
                          <th className="text-right py-1.5 px-2">Avg Price</th>
                          <th className="text-right py-1.5 px-2">Avg SFLA</th>
                          <th className="text-right py-1.5 px-2">Avg PPSF</th>
                          <th className="text-right py-1.5 px-2">Avg Yr Built</th>
                        </tr></thead>
                        <tbody>
                          <tr className="border-b-2 border-gray-400 bg-blue-50 font-bold">
                            <td className="py-1.5 px-2">{poolVcsAnalytics.summary.vcs}</td>
                            <td className="py-1.5 px-2 text-right">{poolVcsAnalytics.summary.count}</td>
                            <td className="py-1.5 px-2 text-right">${poolVcsAnalytics.summary.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            <td className="py-1.5 px-2 text-right">{poolVcsAnalytics.summary.avgSFLA.toLocaleString()}</td>
                            <td className="py-1.5 px-2 text-right">${poolVcsAnalytics.summary.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            <td className="py-1.5 px-2 text-right">{poolVcsAnalytics.summary.avgYearBuilt || '-'}</td>
                          </tr>
                          {poolVcsAnalytics.rows.map(r => (
                            <tr key={r.vcs} className="border-b hover:bg-gray-50">
                              <td className="py-1.5 px-2 font-medium">{r.vcs}</td>
                              <td className="py-1.5 px-2 text-right">{r.count}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                              <td className="py-1.5 px-2 text-right">{r.avgSFLA.toLocaleString()}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                              <td className="py-1.5 px-2 text-right">{r.avgYearBuilt || '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Style Analysis */}
                <div className="border rounded bg-white">
                  <button onClick={() => setPoolAnalyticsExpanded(prev => ({ ...prev, style: !prev.style }))} className="w-full px-3 py-2 flex items-center justify-between hover:bg-gray-50 text-sm">
                    <span className="font-medium text-gray-900">Style Analysis</span>
                    {poolAnalyticsExpanded.style ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                  {poolAnalyticsExpanded.style && (
                    <div className="px-3 pb-3 overflow-x-auto">
                      <table className="min-w-full text-xs">
                        <thead><tr className="border-b">
                          <th className="text-left py-1.5 px-2">Style</th>
                          <th className="text-right py-1.5 px-2"># Sales</th>
                          <th className="text-right py-1.5 px-2">Avg Price</th>
                          <th className="text-right py-1.5 px-2">Avg PPSF</th>
                        </tr></thead>
                        <tbody>
                          <tr className="border-b-2 border-gray-400 bg-blue-50 font-bold">
                            <td className="py-1.5 px-2">{poolStyleAnalytics.summary.styleName}</td>
                            <td className="py-1.5 px-2 text-right">{poolStyleAnalytics.summary.count}</td>
                            <td className="py-1.5 px-2 text-right">${poolStyleAnalytics.summary.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            <td className="py-1.5 px-2 text-right">${poolStyleAnalytics.summary.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                          </tr>
                          {poolStyleAnalytics.rows.map(r => (
                            <tr key={r.style} className="border-b hover:bg-gray-50">
                              <td className="py-1.5 px-2 font-medium">{r.styleName}</td>
                              <td className="py-1.5 px-2 text-right">{r.count}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Type/Use Analysis */}
                <div className="border rounded bg-white">
                  <button onClick={() => setPoolAnalyticsExpanded(prev => ({ ...prev, typeUse: !prev.typeUse }))} className="w-full px-3 py-2 flex items-center justify-between hover:bg-gray-50 text-sm">
                    <span className="font-medium text-gray-900">Type/Use Analysis</span>
                    {poolAnalyticsExpanded.typeUse ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                  {poolAnalyticsExpanded.typeUse && (
                    <div className="px-3 pb-3 overflow-x-auto">
                      <table className="min-w-full text-xs">
                        <thead><tr className="border-b">
                          <th className="text-left py-1.5 px-2">Type/Use</th>
                          <th className="text-right py-1.5 px-2"># Sales</th>
                          <th className="text-right py-1.5 px-2">Avg Price</th>
                          <th className="text-right py-1.5 px-2">Avg PPSF</th>
                        </tr></thead>
                        <tbody>
                          <tr className="border-b-2 border-gray-400 bg-blue-50 font-bold">
                            <td className="py-1.5 px-2">{poolTypeUseAnalytics.summary.typeName}</td>
                            <td className="py-1.5 px-2 text-right">{poolTypeUseAnalytics.summary.count}</td>
                            <td className="py-1.5 px-2 text-right">${poolTypeUseAnalytics.summary.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            <td className="py-1.5 px-2 text-right">${poolTypeUseAnalytics.summary.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                          </tr>
                          {poolTypeUseAnalytics.rows.map(r => (
                            <tr key={r.type} className="border-b hover:bg-gray-50">
                              <td className="py-1.5 px-2 font-medium">{r.typeName}</td>
                              <td className="py-1.5 px-2 text-right">{r.count}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* View Analysis */}
                <div className="border rounded bg-white">
                  <button onClick={() => setPoolAnalyticsExpanded(prev => ({ ...prev, view: !prev.view }))} className="w-full px-3 py-2 flex items-center justify-between hover:bg-gray-50 text-sm">
                    <span className="font-medium text-gray-900">View Analysis</span>
                    {poolAnalyticsExpanded.view ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </button>
                  {poolAnalyticsExpanded.view && (
                    <div className="px-3 pb-3 overflow-x-auto">
                      <table className="min-w-full text-xs">
                        <thead><tr className="border-b">
                          <th className="text-left py-1.5 px-2">View</th>
                          <th className="text-right py-1.5 px-2"># Sales</th>
                          <th className="text-right py-1.5 px-2">Avg Price</th>
                          <th className="text-right py-1.5 px-2">Avg PPSF</th>
                        </tr></thead>
                        <tbody>
                          <tr className="border-b-2 border-gray-400 bg-blue-50 font-bold">
                            <td className="py-1.5 px-2">{poolViewAnalytics.summary.viewName}</td>
                            <td className="py-1.5 px-2 text-right">{poolViewAnalytics.summary.count}</td>
                            <td className="py-1.5 px-2 text-right">${poolViewAnalytics.summary.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            <td className="py-1.5 px-2 text-right">${poolViewAnalytics.summary.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                          </tr>
                          {poolViewAnalytics.rows.map(r => (
                            <tr key={r.view} className="border-b hover:bg-gray-50">
                              <td className="py-1.5 px-2 font-medium">{r.viewName}</td>
                              <td className="py-1.5 px-2 text-right">{r.count}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPrice.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                              <td className="py-1.5 px-2 text-right">${r.avgPPSF.toLocaleString(undefined, { maximumFractionDigits: 0 })}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Filters */}
              <div className="space-y-3 mb-4 pb-4 border-b border-gray-200">
                {/* Row 1: Date range + Search (centered) */}
                <div className="flex flex-wrap items-end justify-center gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Sales Date From</label>
                    <input type="date" value={stagedDateStart} onChange={(e) => { setStagedDateStart(e.target.value); setCompFilters(prev => ({ ...prev, salesDateStart: e.target.value })); }} className="px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Sales Date To</label>
                    <input type="date" value={stagedDateEnd} onChange={(e) => { setStagedDateEnd(e.target.value); setCompFilters(prev => ({ ...prev, salesDateEnd: e.target.value })); }} className="px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Search Block/Lot/Address</label>
                    <input type="text" placeholder="Search..." value={stagedSearch} onChange={(e) => setStagedSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { setCompFilters(prev => ({ ...prev, salesDateStart: stagedDateStart, salesDateEnd: stagedDateEnd })); setSalesPoolSearch(stagedSearch); } }} className="px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500 w-48" />
                  </div>
                  <button
                    onClick={() => { setCompFilters(prev => ({ ...prev, salesDateStart: stagedDateStart, salesDateEnd: stagedDateEnd })); setSalesPoolSearch(stagedSearch); }}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700"
                  >
                    Filter
                  </button>
                  <button
                    onClick={() => { setStagedDateStart(cspDateRange.start); setStagedDateEnd(cspDateRange.end); setStagedSearch(''); setCompFilters(prev => ({ ...prev, salesDateStart: cspDateRange.start, salesDateEnd: cspDateRange.end })); setSalesPoolSearch(''); }}
                    className="px-3 py-1.5 text-xs font-medium text-gray-700 bg-gray-100 border border-gray-300 rounded hover:bg-gray-200"
                  >
                    Reset
                  </button>
                  {Object.keys(salesPoolOverrides).length > 0 && (
                    <button onClick={() => setSalesPoolOverrides({})} className="px-2 py-1.5 text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded hover:bg-orange-100">
                      Clear overrides ({Object.keys(salesPoolOverrides).length})
                    </button>
                  )}
                </div>
                {/* Row 2: Sales Code, VCS, Type/Use, Style, View (centered) */}
                <div className="flex flex-wrap items-end justify-center gap-4">
                  {/* Sales Codes */}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Sales Code</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {compFilters.salesCodes.map(code => (
                        <span key={code} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-blue-100 border border-blue-300 text-blue-800">
                          {code || '00'}
                          <button onClick={() => toggleCompFilterChip('salesCodes')(code)} className="hover:text-blue-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value && !compFilters.salesCodes.includes(e.target.value)) toggleCompFilterChip('salesCodes')(e.target.value); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ Code</option>
                        {uniqueSalesCodes.filter(c => !compFilters.salesCodes.includes(c)).map(code => (
                          <option key={code} value={code}>{code || '00'}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {/* VCS Filter */}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">VCS</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {poolFilterVCS.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-green-100 border border-green-300 text-green-800">
                          {v}<button onClick={() => setPoolFilterVCS(prev => prev.filter(x => x !== v))} className="hover:text-green-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value) setPoolFilterVCS(prev => [...prev, e.target.value]); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ VCS</option>
                        {poolUniqueVCS.filter(v => !poolFilterVCS.includes(v)).map(v => (<option key={v} value={v}>{v}</option>))}
                      </select>
                    </div>
                  </div>
                  {/* Type/Use Filter */}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Type/Use</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {poolFilterType.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-purple-100 border border-purple-300 text-purple-800">
                          {getCodeLabel('typeUse', v)}<button onClick={() => setPoolFilterType(prev => prev.filter(x => x !== v))} className="hover:text-purple-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value) setPoolFilterType(prev => [...prev, e.target.value]); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ Type</option>
                        {poolUniqueTypes.filter(v => !poolFilterType.includes(v)).map(v => (<option key={v} value={v}>{getCodeLabel('typeUse', v)}</option>))}
                      </select>
                    </div>
                  </div>
                  {/* Style Filter */}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Style</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {poolFilterStyle.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-orange-100 border border-orange-300 text-orange-800">
                          {getCodeLabel('style', v)}<button onClick={() => setPoolFilterStyle(prev => prev.filter(x => x !== v))} className="hover:text-orange-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value) setPoolFilterStyle(prev => [...prev, e.target.value]); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ Style</option>
                        {poolUniqueStyles.filter(v => !poolFilterStyle.includes(v)).map(v => (<option key={v} value={v}>{getCodeLabel('style', v)}</option>))}
                      </select>
                    </div>
                  </div>
                  {/* Model Filter */}
                  {hasModels && (
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Model</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {poolFilterModel.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-green-100 border border-green-300 text-green-800">
                          {v}<button onClick={() => setPoolFilterModel(prev => prev.filter(x => x !== v))} className="hover:text-green-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value) setPoolFilterModel(prev => [...prev, e.target.value]); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ Model</option>
                        {poolUniqueModels.filter(v => !poolFilterModel.includes(v)).map(v => (<option key={v} value={v}>{v}</option>))}
                      </select>
                    </div>
                  </div>
                  )}
                  {/* Misc Filter */}
                  {hasMisc && (
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Misc</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {poolFilterMisc.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-yellow-100 border border-yellow-300 text-yellow-800">
                          {miscLabel(v)}<button onClick={() => setPoolFilterMisc(prev => prev.filter(x => x !== v))} className="hover:text-yellow-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value) setPoolFilterMisc(prev => [...prev, e.target.value]); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ Misc</option>
                        {poolUniqueMisc.filter(v => !poolFilterMisc.includes(v)).map(v => (<option key={v} value={v}>{miscLabel(v)}</option>))}
                      </select>
                    </div>
                  </div>
                  )}
                  {/* View Filter */}
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">View</label>
                    <div className="flex flex-wrap items-center gap-1">
                      {poolFilterView.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-full bg-pink-100 border border-pink-300 text-pink-800">
                          {getCodeLabel('view', v)}<button onClick={() => setPoolFilterView(prev => prev.filter(x => x !== v))} className="hover:text-pink-900"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                      <select value="" onChange={(e) => { if (e.target.value) setPoolFilterView(prev => [...prev, e.target.value]); }} className="px-1 py-0.5 text-xs border border-gray-300 rounded">
                        <option value="">+ View</option>
                        {poolUniqueViews.filter(v => !poolFilterView.includes(v)).map(v => (<option key={v} value={v}>{getCodeLabel('view', v)}</option>))}
                      </select>
                    </div>
                  </div>
                  {(poolFilterVCS.length > 0 || poolFilterType.length > 0 || poolFilterStyle.length > 0 || poolFilterModel.length > 0 || poolFilterMisc.length > 0 || poolFilterView.length > 0) && (
                    <button onClick={() => { setPoolFilterVCS([]); setPoolFilterType([]); setPoolFilterStyle([]); setPoolFilterModel([]); setPoolFilterMisc([]); setPoolFilterView([]); }} className="px-2 py-1 text-xs text-gray-600 bg-gray-100 border border-gray-200 rounded hover:bg-gray-200">
                      Clear filters
                    </button>
                  )}
                </div>
              </div>

              {/* Sales Table */}
              <div className="overflow-x-auto overflow-y-auto" style={{ maxHeight: '70vh' }}>
                <table className="min-w-full text-xs">
                  <thead className="bg-gray-50 sticky top-0 z-10">
                    <tr>
                      {(() => {
                        const SortTh = ({ field, label, align = 'left' }) => (
                          <th
                            className={`px-2 py-2 font-medium text-gray-600 cursor-pointer hover:text-blue-600 select-none whitespace-nowrap ${align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'}`}
                            onClick={() => setSalesPoolSort(prev => ({ field, dir: prev.field === field && prev.dir === 'asc' ? 'desc' : 'asc' }))}
                          >
                            {label} {salesPoolSort.field === field ? (salesPoolSort.dir === 'asc' ? '▲' : '▼') : ''}
                          </th>
                        );
                        return (
                          <>
                            <th className="px-2 py-2 text-center font-medium text-gray-600 w-16">Use</th>
                            <SortTh field="property_vcs" label="VCS" />
                            <SortTh field="property_block" label="Block" />
                            <SortTh field="property_lot" label="Lot" />
                            <SortTh field="property_qualifier" label="Qual" />
                            <SortTh field="property_m4_class" label="Class" />
                            <SortTh field="property_location" label="Location" />
                            <SortTh field="asset_design_style" label="Style" />
                            {hasModels && <SortTh field="asset_model" label="Model" />}
                            {hasMisc && <SortTh field="_miscCodes" label="Misc" />}
                            <SortTh field="_currentAsmt" label="Current Asmt" align="right" />
                            <SortTh field="sales_price" label="Sales Price" align="right" />
                            <SortTh field="asset_lot_acre" label="Lot Size Acre/SF" align="right" />
                            <SortTh field="asset_lot_frontage" label="Lot FF" align="right" />
                            <SortTh field="asset_sfla" label="Sq Ft" align="right" />
                            <SortTh field="_ppsf" label="PPSF" align="right" />
                            <SortTh field="sales_nu" label="Sale Code" align="center" />
                            <SortTh field="sales_date" label="Sale Date" />
                            <SortTh field="asset_year_built" label="Yr Built" align="right" />
                            <SortTh field="asset_view" label="View" />
                            <SortTh field="asset_type_use" label="Type/Use" />
                            <SortTh field="_salesRatio" label="S Ratio" align="right" />
                          </>
                        );
                      })()}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(() => {
                      // Only show sales within date range by default; show all only if both dates cleared
                      const hasDateFilter = compFilters.salesDateStart || compFilters.salesDateEnd;
                      let displayed = hasDateFilter
                        ? salesPoolEntries.filter(p => p._inDateRange)
                        : [...salesPoolEntries];

                      // Search filter
                      if (salesPoolSearch) {
                        const q = salesPoolSearch.toLowerCase();
                        displayed = displayed.filter(p =>
                          (p.property_block || '').toLowerCase().includes(q) ||
                          (p.property_lot || '').toLowerCase().includes(q) ||
                          (p.property_location || '').toLowerCase().includes(q)
                        );
                      }

                      // Display filters
                      if (poolFilterVCS.length > 0) displayed = displayed.filter(p => poolFilterVCS.includes(p.property_vcs));
                      if (poolFilterType.length > 0) displayed = displayed.filter(p => poolFilterType.includes(p.asset_type_use));
                      if (poolFilterStyle.length > 0) displayed = displayed.filter(p => poolFilterStyle.includes(p.asset_design_style));
                      if (poolFilterModel.length > 0) displayed = displayed.filter(p => poolFilterModel.includes(p.asset_model));
                      if (poolFilterMisc.length > 0) displayed = displayed.filter(p => getMiscCodes(p, vendorType).some(c => poolFilterMisc.includes(c)));
                      if (poolFilterView.length > 0) displayed = displayed.filter(p => poolFilterView.includes(p.asset_view));

                      // Compute derived fields for sorting and display.
                      // SFLA + PPSF use the adjusted SFLA so the table lines
                      // up with the size filter and the Detailed comp grid.
                      displayed = displayed.map(p => {
                        const adjSfla = getAdjustedSFLA(p) || 0;
                        return {
                          ...p,
                          _adjustedSfla: adjSfla,
                          _miscCodes: getMiscCodes(p, vendorType).join(', '),
                          _currentAsmt: p.values_mod_total || p.values_cama_total || 0,
                          _ppsf: p.sales_price && adjSfla > 0 ? p.sales_price / adjSfla : 0,
                          // Sales Ratio = Current Assessment / Sale Price (calculate on ALL sales)
                          _salesRatio: (p.values_mod_total || p.values_cama_total) && p.sales_price > 0
                            ? ((p.values_mod_total || p.values_cama_total) / p.sales_price) * 100
                            : 0,
                        };
                      });

                      // Sort
                      displayed.sort((a, b) => {
                        const dir = salesPoolSort.dir === 'asc' ? 1 : -1;
                        const field = salesPoolSort.field;
                        // Re-route asset_sfla sort to the adjusted derived field
                        const effectiveField = field === 'asset_sfla' ? '_adjustedSfla' : field;
                        const aVal = a[effectiveField];
                        const bVal = b[effectiveField];
                        // Numeric fields
                        if (['sales_price', 'asset_sfla', '_adjustedSfla', 'asset_year_built', 'asset_lot_acre', 'asset_lot_sf', 'asset_lot_frontage', '_ppsf', '_salesRatio', '_currentAsmt', 'asset_building_class'].includes(field)) {
                          return ((parseFloat(aVal) || 0) - (parseFloat(bVal) || 0)) * dir;
                        }
                        // Block / Lot / Qualifier are strings but should sort
                        // numerically (1, 2, 10, 100 — not 1, 10, 100, 2).
                        if (['property_block', 'property_lot', 'property_qualifier'].includes(field)) {
                          return String(aVal || '').localeCompare(String(bVal || ''), undefined, { numeric: true, sensitivity: 'base' }) * dir;
                        }
                        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
                      });

                      if (displayed.length === 0) {
                        return (
                          <tr>
                            <td colSpan={19 + (hasModels ? 1 : 0) + (hasMisc ? 1 : 0)} className="px-4 py-8 text-center text-gray-500">
                              No sales match the current filters.
                            </td>
                          </tr>
                        );
                      }

                      return displayed.map((p, idx) => {
                        const key = p._poolKey;
                        const included = p._included;

                        // Format lot size: acre with decimals + (SF with comma)
                        const lotSizeDisplay = (() => {
                          const acre = p.asset_lot_acre ? Number(p.asset_lot_acre) : null;
                          const sf = p.asset_lot_sf ? Number(p.asset_lot_sf) : null;
                          if (acre && sf) return `${acre.toFixed(2)} (${sf.toLocaleString()})`;
                          if (acre) return acre.toFixed(2);
                          if (sf) return `(${sf.toLocaleString()})`;
                          return '-';
                        })();

                        return (
                          <tr
                            key={key + '-' + idx}
                            className={`${included ? 'bg-green-50' : ''} hover:bg-blue-50 transition-colors`}
                          >
                            <td className="px-2 py-1.5 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  onClick={() => setSalesPoolOverrides(prev => {
                                    const next = { ...prev };
                                    if (next[key] === true) { delete next[key]; } else { next[key] = true; }
                                    return next;
                                  })}
                                  className={`p-0.5 rounded ${included ? 'bg-green-500 text-white' : 'bg-gray-100 text-gray-400 hover:bg-green-200'}`}
                                  title="Include in pool"
                                >
                                  <CheckCircle className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => setSalesPoolOverrides(prev => {
                                    const next = { ...prev };
                                    if (next[key] === false) { delete next[key]; } else { next[key] = false; }
                                    return next;
                                  })}
                                  className={`p-0.5 rounded ${p._override === false ? 'bg-red-500 text-white' : 'bg-gray-100 text-gray-400 hover:bg-red-200'}`}
                                  title="Exclude from pool"
                                >
                                  <XCircle className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              {p.property_vcs || ''}
                              {p._isFarm && <span className="ml-1 px-1 py-0.5 text-[10px] font-medium bg-amber-100 text-amber-800 rounded" title="Farm Sale">FARM</span>}
                              {p._isPackage && !p._isFarm && <span className="ml-1 px-1 py-0.5 text-[10px] font-medium bg-violet-100 text-violet-800 rounded" title="Package Sale">PKG</span>}
                            </td>
                            <td className="px-2 py-1.5">{p.property_block}</td>
                            <td className="px-2 py-1.5">{p.property_lot}</td>
                            <td className="px-2 py-1.5">{p.property_qualifier || ''}</td>
                            <td className="px-2 py-1.5">{p.property_m4_class || ''}</td>
                            <td className="px-2 py-1.5 truncate max-w-[180px]">{p.property_location || ''}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_design_style ? getCodeLabel('style', p.asset_design_style) : ''}</td>
                            {hasModels && <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_model || ''}</td>}
                            {hasMisc && <td className="px-2 py-1.5 whitespace-nowrap" title={getMiscCodes(p, vendorType).map(miscLabel).join('\n')}>{p._miscCodes}</td>}
                            <td className="px-2 py-1.5 text-right font-mono">
                              {p._currentAsmt > 0 ? `$${Number(p._currentAsmt).toLocaleString()}` : '-'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono">
                              {p.sales_price ? `$${Number(p.sales_price).toLocaleString()}` : '-'}
                            </td>
                            <td className="px-2 py-1.5 text-right whitespace-nowrap">{lotSizeDisplay}</td>
                            <td className="px-2 py-1.5 text-right">{p.asset_lot_frontage || '-'}</td>
                            <td className="px-2 py-1.5 text-right">{p._adjustedSfla > 0 ? Number(p._adjustedSfla).toLocaleString() : '-'}</td>
                            <td className="px-2 py-1.5 text-right font-mono">
                              {p._ppsf > 0 ? `$${p._ppsf.toFixed(0)}` : '-'}
                            </td>
                            <td className="px-2 py-1.5 text-center">{displaySalesNu(p, '00')}</td>
                            <td className="px-2 py-1.5">{p.sales_date || ''}</td>
                            <td className="px-2 py-1.5 text-right">{p.asset_year_built || ''}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_view ? getCodeLabel('view', p.asset_view) : ''}</td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_type_use ? getCodeLabel('typeUse', p.asset_type_use) : ''}</td>
                            <td className="px-2 py-1.5 text-right font-mono">
                              {p._salesRatio > 0 ? `${p._salesRatio.toFixed(1)}%` : '-'}
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>

              {/* Legend */}
              <div className="mt-3 flex items-center gap-4 text-xs text-gray-500">
                <span className="flex items-center gap-1"><CheckCircle className="w-3.5 h-3.5 text-green-500" /> Include</span>
                <span className="flex items-center gap-1"><XCircle className="w-3.5 h-3.5 text-red-500" /> Exclude</span>
                <span>Green row = included in pool</span>
                <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded">FARM</span>
                <span className="px-1.5 py-0.5 bg-violet-100 text-violet-800 rounded">PKG</span>
              </div>
            </div>
          </div>
        )}

        {/* SEARCH TAB */}
        {activeSubTab === 'search' && (
          <div className="space-y-8">
            {/* SECTION 1: Which properties do you want to evaluate? */}
            <div className="bg-white border border-gray-300 rounded-lg p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4 text-center">
                Which properties do you want to evaluate?
              </h3>

              <div className="space-y-4">
                {/* VCS and Type/Use side-by-side - centered */}
                <div className="grid grid-cols-2 gap-6 max-w-2xl mx-auto">
                  {/* VCS Dropdown */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">VCS</label>
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) {
                          toggleChip(subjectVCS, setSubjectVCS)(e.target.value);
                        }
                      }}
                      className="w-full max-w-xs px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Select VCS...</option>
                      {uniqueVCS.map(vcs => (
                        <option key={vcs} value={vcs}>{vcs}</option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500 mt-1">Blank for full town</p>
                    {/* VCS Chips */}
                    {subjectVCS.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {subjectVCS.map(vcs => (
                          <span
                            key={vcs}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full text-xs"
                          >
                            {vcs}
                            <button
                              onClick={() => toggleChip(subjectVCS, setSubjectVCS)(vcs)}
                              className="ml-0.5 text-blue-600 hover:text-blue-800"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Type/Use Dropdown */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Type/Use Codes</label>
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) {
                          toggleChip(subjectTypeUse, setSubjectTypeUse)(e.target.value);
                        }
                      }}
                      className="w-full max-w-xs px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Select Type/Use...</option>
                      {uniqueTypeUse.map(type => (
                        <option key={type} value={type}>{getCodeLabel('typeUse', type)}</option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500 mt-1">Can select multiple. Blank for all</p>
                    {/* Type/Use Chips */}
                    {subjectTypeUse.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {subjectTypeUse.map(type => (
                          <span
                            key={type}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-800 rounded-full text-xs"
                          >
                            {getCodeLabel('typeUse', type)}
                            <button
                              onClick={() => toggleChip(subjectTypeUse, setSubjectTypeUse)(type)}
                              className="ml-0.5 text-green-600 hover:text-green-800"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline Block/Lot/Qual Entry Rows */}
                {pendingBlockLotRows.length > 0 && (
                  <div className="space-y-2 pt-2 max-w-2xl mx-auto">
                    {pendingBlockLotRows.map((row, idx) => (
                      <div key={idx} className="flex items-center justify-center gap-3">
                        <div className="grid grid-cols-3 gap-3 w-full max-w-md">
                          <div>
                            {idx === 0 && <label className="block text-xs font-medium text-gray-600 mb-1">Block</label>}
                            <input
                              type="text"
                              value={row.block}
                              onChange={(e) => {
                                const updated = [...pendingBlockLotRows];
                                updated[idx] = { ...updated[idx], block: e.target.value };
                                setPendingBlockLotRows(updated);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && row.block && row.lot) {
                                  const key = `${row.block}-${row.lot}${row.qualifier ? `-${row.qualifier}` : ''}`;
                                  if (!manualProperties.includes(key)) {
                                    setManualProperties(prev => [...prev, key]);
                                  }
                                  setPendingBlockLotRows(prev => prev.filter((_, i) => i !== idx));
                                }
                              }}
                              placeholder="Block"
                              className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                          <div>
                            {idx === 0 && <label className="block text-xs font-medium text-gray-600 mb-1">Lot</label>}
                            <input
                              type="text"
                              value={row.lot}
                              onChange={(e) => {
                                const updated = [...pendingBlockLotRows];
                                updated[idx] = { ...updated[idx], lot: e.target.value };
                                setPendingBlockLotRows(updated);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && row.block && row.lot) {
                                  const key = `${row.block}-${row.lot}${row.qualifier ? `-${row.qualifier}` : ''}`;
                                  if (!manualProperties.includes(key)) {
                                    setManualProperties(prev => [...prev, key]);
                                  }
                                  setPendingBlockLotRows(prev => prev.filter((_, i) => i !== idx));
                                }
                              }}
                              placeholder="Lot"
                              className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                          <div>
                            {idx === 0 && <label className="block text-xs font-medium text-gray-600 mb-1">Qual</label>}
                            <input
                              type="text"
                              value={row.qualifier}
                              onChange={(e) => {
                                const updated = [...pendingBlockLotRows];
                                updated[idx] = { ...updated[idx], qualifier: e.target.value };
                                setPendingBlockLotRows(updated);
                              }}
                              onBlur={() => {
                                if (row.block && row.lot) {
                                  const key = `${row.block}-${row.lot}${row.qualifier ? `-${row.qualifier}` : ''}`;
                                  if (!manualProperties.includes(key)) {
                                    setManualProperties(prev => [...prev, key]);
                                  }
                                  setPendingBlockLotRows(prev => prev.filter((_, i) => i !== idx));
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && row.block && row.lot) {
                                  const key = `${row.block}-${row.lot}${row.qualifier ? `-${row.qualifier}` : ''}`;
                                  if (!manualProperties.includes(key)) {
                                    setManualProperties(prev => [...prev, key]);
                                  }
                                  setPendingBlockLotRows(prev => prev.filter((_, i) => i !== idx));
                                }
                              }}
                              placeholder="Qual"
                              className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        </div>
                        <button
                          onClick={() => setPendingBlockLotRows(prev => prev.filter((_, i) => i !== idx))}
                          className="text-gray-400 hover:text-gray-600 p-1"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Manual Properties Chips */}
                {manualProperties.length > 0 && (
                  <div className="pt-2 max-w-2xl mx-auto text-center">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Manual Properties ({manualProperties.length})
                    </label>
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {manualProperties.map(key => (
                        <span
                          key={key}
                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-100 text-purple-800 rounded-full text-xs"
                        >
                          {key}
                          <button
                            onClick={() => setManualProperties(prev => prev.filter(k => k !== key))}
                            className="ml-0.5 text-purple-600 hover:text-purple-800"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Centered Buttons */}
                <div className="flex justify-center gap-3 pt-3">
                  <button
                    onClick={() => setPendingBlockLotRows(prev => [...prev, { block: '', lot: '', qualifier: '' }])}
                    className="px-4 py-2 bg-white border border-gray-300 rounded hover:bg-gray-50 text-sm font-medium"
                  >
                    New Block/Lot/Qual
                  </button>
                  <button
                    onClick={() => setShowManualEntryModal(true)}
                    className="px-4 py-2 bg-white border border-gray-300 rounded hover:bg-gray-50 text-sm font-medium inline-flex items-center gap-2"
                  >
                    <Upload className="w-4 h-4" />
                    Import Block/Lot/Qual
                  </button>
                </div>
              </div>
            </div>

            {/* Adjustment Bracket - Between sections, centered */}
            <div className="bg-white border border-gray-300 rounded-lg p-4 mb-4">
              <div className="flex justify-center items-center gap-4">
                <label className="text-sm font-medium text-gray-700">Adjustment Bracket</label>
                <select
                  value={compFilters.adjustmentBracket || ''}
                  onChange={(e) => {
                    const newValue = e.target.value;
                    setCompFilters(prev => ({
                      ...prev,
                      adjustmentBracket: newValue,
                      autoAdjustment: newValue === 'auto'
                    }));
                  }}
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded w-64"
                >
                  <option value="">Select bracket...</option>
                  <option value="auto">Auto (based on mapping)</option>
                  <optgroup label="Default Brackets">
                    {CME_BRACKETS.map((bracket, idx) => (
                      <option key={idx} value={`bracket_${idx}`}>{bracket.label}</option>
                    ))}
                  </optgroup>
                  {customBrackets.length > 0 && (
                    <optgroup label="Custom Brackets">
                      {customBrackets.map((bracket) => (
                        <option key={bracket.bracket_id} value={bracket.bracket_id}>{bracket.bracket_name}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <label className="flex items-center gap-1 text-sm whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={compFilters.adjustmentBracket === 'auto'}
                    onChange={(e) => {
                      setCompFilters(prev => ({
                        ...prev,
                        adjustmentBracket: e.target.checked ? 'auto' : '',
                        autoAdjustment: e.target.checked
                      }));
                    }}
                    className="rounded"
                  />
                  <span className="text-gray-700">Auto</span>
                </label>
              </div>
            </div>

            {/* SECTION 2: Which comparables do you want to use? */}
            <div className="bg-white border border-gray-300 rounded-lg p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4 text-center">
                Which comparables do you want to use?
              </h3>

              {/* Row 1: Sales Codes + Sales Between (centered) */}
              <div className="flex flex-wrap items-start justify-center gap-8 mb-4">
                {/* Sales Codes - Dropdown with chips */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Sales Codes</label>
                  <div className="flex flex-wrap items-center gap-1">
                    {compFilters.salesCodes.map(code => (
                      <span key={code} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full text-xs">
                        {code || '(blank)'}
                        <button onClick={() => toggleCompFilterChip('salesCodes')(code)} className="text-blue-600 hover:text-blue-800"><X className="w-3 h-3" /></button>
                      </span>
                    ))}
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('salesCodes')(e.target.value); }}
                      className="px-1 py-0.5 text-xs border border-gray-300 rounded w-20"
                    >
                      <option value="">+ Code</option>
                      {uniqueSalesCodes.filter(c => !compFilters.salesCodes.includes(c)).map(code => (
                        <option key={code} value={code}>{code || '(blank)'}</option>
                      ))}
                    </select>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">Can select multiple sales codes. Blank for all</p>
                </div>
                {/* Sales Between */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Sales Between</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={compFilters.salesDateStart}
                      onChange={(e) => setCompFilters(prev => ({ ...prev, salesDateStart: e.target.value }))}
                      className="px-2 py-1 border border-gray-300 rounded text-sm w-36"
                    />
                    <span className="text-sm">and</span>
                    <input
                      type="date"
                      value={compFilters.salesDateEnd}
                      onChange={(e) => setCompFilters(prev => ({ ...prev, salesDateEnd: e.target.value }))}
                      className="px-2 py-1 border border-gray-300 rounded text-sm w-36"
                    />
                  </div>
                </div>
              </div>

              {/* Row 1.5: Search Radius (centered, gated on subject geocode).
                  Sits above the VCS row so the admin sees it as one of the
                  primary "narrow the pool" knobs. Disabled with an explanation
                  when no subject is loaded yet or the subject has no lat/lng —
                  in that case we can't compute Haversine distances, so we
                  don't pretend we can. */}
              {(() => {
                const probe = (Array.isArray(window.__cmeSubjectsForGeo) && window.__cmeSubjectsForGeo[0]) || null;
                const subjectGeocoded = !!(
                  probe &&
                  Number.isFinite(parseFloat(probe.property_latitude)) &&
                  Number.isFinite(parseFloat(probe.property_longitude))
                );
                // Fall back to a simpler check if the probe isn't populated:
                // `properties` always has lat/lng on geocoded rows, so we
                // just look at whether ANY property has coords. The actual
                // per-subject gate happens at filter time inside the loop.
                const anyGeocoded = subjectGeocoded || (Array.isArray(properties) && properties.some(p =>
                  Number.isFinite(parseFloat(p?.property_latitude)) &&
                  Number.isFinite(parseFloat(p?.property_longitude))
                ));
                const disabled = !anyGeocoded;
                return (
                  <div className="max-w-xl mx-auto mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Search Radius (miles from subject)
                      {disabled && (
                        <span className="ml-2 text-xs font-normal text-amber-700">
                          — geocode data required
                        </span>
                      )}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="0.25"
                        value={compFilters.maxDistanceMiles}
                        onChange={(e) => setCompFilters(prev => ({ ...prev, maxDistanceMiles: e.target.value }))}
                        placeholder={disabled ? 'Geocode subject first' : 'e.g. 1.0 — blank for no limit'}
                        disabled={disabled}
                        className={`flex-1 px-2 py-1 border border-gray-300 rounded text-sm ${disabled ? 'bg-gray-100 text-gray-400' : ''}`}
                      />
                      <span className="text-sm text-gray-500 whitespace-nowrap">miles</span>
                      {compFilters.maxDistanceMiles && (
                        <button
                          type="button"
                          onClick={() => setCompFilters(prev => ({ ...prev, maxDistanceMiles: '' }))}
                          className="px-2 py-1 text-xs text-gray-500 border border-gray-300 rounded hover:bg-gray-50"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {disabled
                        ? 'No properties in this job have lat/lng yet. Run the Geocoder, then come back here.'
                        : 'Straight-line distance from subject. Comps without coordinates are excluded when set. Blank or 0 = no distance limit.'}
                    </p>
                  </div>
                );
              })()}

              {/* Row 2: VCS (centered) */}
              <div className="max-w-xl mx-auto mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">VCS</label>
                <div className="flex items-center gap-2">
                  <select
                    value=""
                    onChange={(e) => { if (e.target.value) toggleCompFilterChip('vcs')(e.target.value); }}
                    className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                    disabled={compFilters.sameVCS}
                  >
                    <option value="">{compFilters.sameVCS ? '' : 'Select VCS...'}</option>
                    {uniqueVCS.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <label className="flex items-center gap-1 text-sm whitespace-nowrap">
                    <span className="text-gray-500">OR Same VCS</span>
                    <input type="checkbox" checked={compFilters.sameVCS} onChange={(e) => setCompFilters(prev => ({ ...prev, sameVCS: e.target.checked }))} className="rounded" />
                  </label>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">Blank for full town. May take very long on large towns</p>
                {!compFilters.sameVCS && compFilters.vcs.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {compFilters.vcs.map(v => (
                      <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-100 text-blue-800 rounded text-xs">
                        {v}<button onClick={() => toggleCompFilterChip('vcs')(v)} className="text-blue-600 hover:text-blue-800"><X className="w-3 h-3" /></button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Row 3: Neighborhood (centered under VCS) */}
              <div className="max-w-xl mx-auto mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">Neighborhood</label>
                <div className="flex items-center gap-2">
                  <select
                    value=""
                    onChange={(e) => { if (e.target.value) toggleCompFilterChip('neighborhood')(e.target.value); }}
                    className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                    disabled={compFilters.sameNeighborhood}
                  >
                    <option value="">{compFilters.sameNeighborhood ? '' : 'Select...'}</option>
                    {uniqueNeighborhood.map(n => <option key={n} value={n}>{n}</option>)}
                  </select>
                  <label className="flex items-center gap-1 text-sm whitespace-nowrap">
                    <span className="text-gray-500">OR Same Neighborhood</span>
                    <input type="checkbox" checked={compFilters.sameNeighborhood} onChange={(e) => setCompFilters(prev => ({ ...prev, sameNeighborhood: e.target.checked }))} className="rounded" />
                  </label>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">Blank for full neighborhood</p>
                {!compFilters.sameNeighborhood && compFilters.neighborhood.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {compFilters.neighborhood.map(n => (
                      <span key={n} className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-800 rounded text-xs">
                        {n}<button onClick={() => toggleCompFilterChip('neighborhood')(n)} className="text-green-600 hover:text-green-800"><X className="w-3 h-3" /></button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Row 4: Lot Size (centered) */}
              <div className="flex justify-center items-center gap-4 mb-4">
                <label className="text-sm font-medium text-gray-700">Lot Size (Acre) Between</label>
                <input
                  type="number"
                  step="0.01"
                  value={compFilters.lotAcreMin}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, lotAcreMin: e.target.value }))}
                  className="w-24 px-2 py-1 border border-gray-300 rounded text-sm"
                  placeholder=""
                  disabled={compFilters.sameLotSize}
                />
                <span className="text-sm">and</span>
                <input
                  type="number"
                  step="0.01"
                  value={compFilters.lotAcreMax}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, lotAcreMax: e.target.value }))}
                  className="w-24 px-2 py-1 border border-gray-300 rounded text-sm"
                  placeholder=""
                  disabled={compFilters.sameLotSize}
                />
                <label className="flex items-center gap-1 text-sm whitespace-nowrap">
                  <span className="text-gray-500">OR Similar Lot Size</span>
                  <input type="checkbox" checked={compFilters.sameLotSize} onChange={(e) => setCompFilters(prev => ({ ...prev, sameLotSize: e.target.checked }))} className="rounded" />
                </label>
              </div>

              {/* Row 5: Built Within / Comparable Built Between */}
              <div className="flex justify-center items-center gap-2 mb-3 text-sm">
                <span className="font-medium text-gray-700">Built within</span>
                <input
                  type="number"
                  value={compFilters.builtWithinYears}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, builtWithinYears: parseInt(e.target.value) || 0, useBuiltRange: false }))}
                  className="w-12 px-1 py-1 border border-gray-300 rounded text-sm text-center"
                />
                <span className="text-gray-600">years of each other</span>
                <span className="font-bold text-gray-800 mx-2">Or</span>
                <span className="font-medium text-gray-700">Comparable Built Between</span>
                <input
                  type="number"
                  value={compFilters.builtYearMin}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, builtYearMin: e.target.value, useBuiltRange: true }))}
                  className="w-16 px-1 py-1 border border-gray-300 rounded text-sm text-center"
                  placeholder="YYYY"
                />
                <span>and</span>
                <input
                  type="number"
                  value={compFilters.builtYearMax}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, builtYearMax: e.target.value, useBuiltRange: true }))}
                  className="w-16 px-1 py-1 border border-gray-300 rounded text-sm text-center"
                  placeholder="YYYY"
                />
              </div>

              {/* Row 6: Size Within / Comparable Size Between */}
              <div className="flex justify-center items-center gap-2 mb-4 text-sm">
                <span className="font-medium text-gray-700">Size within</span>
                <input
                  type="number"
                  value={compFilters.sizeWithinSqft}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, sizeWithinSqft: parseInt(e.target.value) || 0, useSizeRange: false }))}
                  className="w-16 px-1 py-1 border border-gray-300 rounded text-sm text-center"
                />
                <span className="text-gray-600">sqft of each other</span>
                <span className="font-bold text-gray-800 mx-2">Or</span>
                <span className="font-medium text-gray-700">Comparable Size Between</span>
                <input
                  type="number"
                  value={compFilters.sizeMin}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, sizeMin: e.target.value, useSizeRange: true }))}
                  className="w-16 px-1 py-1 border border-gray-300 rounded text-sm text-center"
                  placeholder="sqft"
                />
                <span>and</span>
                <input
                  type="number"
                  value={compFilters.sizeMax}
                  onChange={(e) => setCompFilters(prev => ({ ...prev, sizeMax: e.target.value, useSizeRange: true }))}
                  className="w-16 px-1 py-1 border border-gray-300 rounded text-sm text-center"
                  placeholder="sqft"
                />
              </div>

              {/* Row 5-6: Attribute Filters (2x3 grid) */}
              <div className="grid grid-cols-3 gap-4 mb-4">
                {/* Zone */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Zone</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('zone')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameZone}
                    >
                      <option value="">Select...</option>
                      {uniqueZone.map(z => <option key={z} value={z}>{z}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same Zone</span>
                      <input type="checkbox" checked={compFilters.sameZone} onChange={(e) => setCompFilters(prev => ({ ...prev, sameZone: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameZone && compFilters.zone?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.zone.map(z => (
                        <span key={z} className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-100 text-purple-800 rounded text-xs">
                          {z}<button onClick={() => toggleCompFilterChip('zone')(z)} className="text-purple-600 hover:text-purple-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {/* Building Class */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Building Class</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('buildingClass')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameBuildingClass}
                    >
                      <option value="">Select...</option>
                      {uniqueBuildingClass.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same Building Class</span>
                      <input type="checkbox" checked={compFilters.sameBuildingClass} onChange={(e) => setCompFilters(prev => ({ ...prev, sameBuildingClass: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameBuildingClass && compFilters.buildingClass?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.buildingClass.map(c => (
                        <span key={c} className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-100 text-amber-800 rounded text-xs">
                          {c}<button onClick={() => toggleCompFilterChip('buildingClass')(c)} className="text-amber-600 hover:text-amber-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {/* Type/Use */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Type/Use</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('typeUse')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameTypeUse}
                    >
                      <option value="">Select...</option>
                      {uniqueTypeUse.map(t => <option key={t} value={t}>{getCodeLabel('typeUse', t)}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same Type/Use</span>
                      <input type="checkbox" checked={compFilters.sameTypeUse} onChange={(e) => setCompFilters(prev => ({ ...prev, sameTypeUse: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameTypeUse && compFilters.typeUse?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.typeUse.map(t => (
                        <span key={t} className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-100 text-indigo-800 rounded text-xs">
                          {getCodeLabel('typeUse', t)}<button onClick={() => toggleCompFilterChip('typeUse')(t)} className="text-indigo-600 hover:text-indigo-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {/* Style */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Style</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('style')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameStyle}
                    >
                      <option value="">Select...</option>
                      {uniqueStyle.map(s => <option key={s} value={s}>{getCodeLabel('style', s)}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same Style</span>
                      <input type="checkbox" checked={compFilters.sameStyle} onChange={(e) => setCompFilters(prev => ({ ...prev, sameStyle: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameStyle && compFilters.style?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.style.map(s => (
                        <span key={s} className="inline-flex items-center gap-1 px-2 py-0.5 bg-pink-100 text-pink-800 rounded text-xs">
                          {getCodeLabel('style', s)}<button onClick={() => toggleCompFilterChip('style')(s)} className="text-pink-600 hover:text-pink-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {/* Model */}
                {hasModels && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Model</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('model')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameModel}
                    >
                      <option value="">Select...</option>
                      {uniqueModel.filter(m => !compFilters.model?.includes(m)).map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same Model</span>
                      <input type="checkbox" checked={!!compFilters.sameModel} onChange={(e) => setCompFilters(prev => ({ ...prev, sameModel: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameModel && compFilters.model?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.model.map(m => (
                        <span key={m} className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-800 rounded text-xs">
                          {m}<button onClick={() => toggleCompFilterChip('model')(m)} className="text-green-600 hover:text-green-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                )}
                {/* Misc */}
                {hasMisc && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Misc</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('misc')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                    >
                      <option value="">Select...</option>
                      {uniqueMisc.filter(c => !compFilters.misc?.includes(c)).map(c => <option key={c} value={c}>{miscLabel(c)}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap" title="Comp must carry the same selected misc code(s) as the subject">
                      <span className="text-gray-500">Match Subject</span>
                      <input type="checkbox" checked={!!compFilters.matchMiscSubject} disabled={!compFilters.misc?.length} onChange={(e) => setCompFilters(prev => ({ ...prev, matchMiscSubject: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {compFilters.misc?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.misc.map(c => (
                        <span key={c} className="inline-flex items-center gap-1 px-2 py-0.5 bg-yellow-100 text-yellow-800 rounded text-xs">
                          {miscLabel(c)}<button onClick={() => toggleCompFilterChip('misc')(c)} className="text-yellow-600 hover:text-yellow-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                )}
                {/* Story Height */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Story Height</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('storyHeight')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameStoryHeight}
                    >
                      <option value="">Select...</option>
                      {uniqueStoryHeight.map(h => <option key={h} value={h}>{getCodeLabel('storyHeight', h)}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same Story Height</span>
                      <input type="checkbox" checked={compFilters.sameStoryHeight} onChange={(e) => setCompFilters(prev => ({ ...prev, sameStoryHeight: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameStoryHeight && compFilters.storyHeight?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.storyHeight.map(h => (
                        <span key={h} className="inline-flex items-center gap-1 px-2 py-0.5 bg-teal-100 text-teal-800 rounded text-xs">
                          {getCodeLabel('storyHeight', h)}<button onClick={() => toggleCompFilterChip('storyHeight')(h)} className="text-teal-600 hover:text-teal-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {/* View */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">View</label>
                  <div className="flex items-center gap-2">
                    <select
                      value=""
                      onChange={(e) => { if (e.target.value) toggleCompFilterChip('view')(e.target.value); }}
                      className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm"
                      disabled={compFilters.sameView}
                    >
                      <option value="">Select...</option>
                      {uniqueView.map(v => <option key={v} value={v}>{getCodeLabel('view', v)}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                      <span className="text-gray-500">OR Same View</span>
                      <input type="checkbox" checked={compFilters.sameView} onChange={(e) => setCompFilters(prev => ({ ...prev, sameView: e.target.checked }))} className="rounded" />
                    </label>
                  </div>
                  {!compFilters.sameView && compFilters.view?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {compFilters.view.map(v => (
                        <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 bg-cyan-100 text-cyan-800 rounded text-xs">
                          {getCodeLabel('view', v)}<button onClick={() => toggleCompFilterChip('view')(v)} className="text-cyan-600 hover:text-cyan-800"><X className="w-3 h-3" /></button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Farm Sales Mode - Centered */}
              <div className="mt-4 pt-4 border-t border-gray-200">
                <div className="flex justify-center">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={compFilters.farmSalesMode}
                      onChange={(e) => setCompFilters(prev => ({ ...prev, farmSalesMode: e.target.checked }))}
                      className="rounded"
                    />
                    <span className="font-medium text-gray-900">Farm Sales Mode</span>
                    <span className="text-gray-600">- Farm subjects (3A+3B) compare to farm comps using combined lot acreage</span>
                  </label>
                </div>
              </div>

              {/* Tolerances - Centered */}
              <div className="mt-4 pt-4 border-t border-gray-200">
                <div className="flex justify-center gap-8">
                  {/* Individual Adj */}
                  <div className="flex items-center gap-2">
                    <label className="text-sm text-gray-700">Individual adj within</label>
                    <input
                      type="number"
                      value={compFilters.individualAdjPct}
                      onChange={(e) => setCompFilters(prev => ({ ...prev, individualAdjPct: parseFloat(e.target.value) || 0 }))}
                      className="w-16 px-2 py-1 border border-gray-300 rounded text-sm"
                      min="0"
                    />
                    <span className="text-sm text-gray-600">%</span>
                  </div>
                  {/* Net Adj */}
                  <div className="flex items-center gap-2">
                    <label className="text-sm text-gray-700">Net adj within</label>
                    <input
                      type="number"
                      value={compFilters.netAdjPct}
                      onChange={(e) => setCompFilters(prev => ({ ...prev, netAdjPct: parseFloat(e.target.value) || 0 }))}
                      className="w-16 px-2 py-1 border border-gray-300 rounded text-sm"
                      min="0"
                    />
                    <span className="text-sm text-gray-600">%</span>
                  </div>
                  {/* Gross Adj */}
                  <div className="flex items-center gap-2">
                    <label className="text-sm text-gray-700">Gross adj within</label>
                    <input
                      type="number"
                      value={compFilters.grossAdjPct}
                      onChange={(e) => setCompFilters(prev => ({ ...prev, grossAdjPct: parseFloat(e.target.value) || 0 }))}
                      className="w-16 px-2 py-1 border border-gray-300 rounded text-sm"
                      min="0"
                    />
                    <span className="text-sm text-gray-600">%</span>
                  </div>
                </div>
              </div>

              {/* Adjustment Grid Warning */}
              {adjustmentGrid.length === 0 && (
                <div className="mt-6 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
                  <div className="flex items-start gap-3">
                    <div className="flex-shrink-0 text-yellow-600">
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                      </svg>
                    </div>
                    <div>
                      <h4 className="text-sm font-semibold text-yellow-900 mb-1">
                        No Adjustment Grid Configured
                      </h4>
                      <p className="text-sm text-yellow-800 mb-2">
                        All comparable adjustments will be <strong>$0</strong> until you configure adjustment values.
                      </p>
                      <p className="text-xs text-yellow-700">
                        <strong>To fix:</strong> Go to the <button onClick={() => setActiveSubTab('adjustments')} className="underline font-semibold hover:text-yellow-900">Adjustments tab</button>,
                        review the default values, make any changes, and click <strong>"Save Adjustments"</strong>.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Evaluate Button */}
              <div className="mt-6 pt-6 border-t border-gray-300">
                <div className="flex flex-col items-center mb-4">
                  <div className="space-y-2">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        checked={evaluationMode === 'fresh'}
                        onChange={() => setEvaluationMode('fresh')}
                        className="rounded"
                      />
                      <span className="text-sm">Fresh evaluation (delete all saved results)</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        checked={evaluationMode === 'keep'}
                        onChange={() => setEvaluationMode('keep')}
                        className="rounded"
                      />
                      <span className="text-sm">Keep saved results</span>
                    </label>
                  </div>

                  <div className="mt-3 flex items-center justify-center gap-3">
                    <button
                      onClick={handleEvaluate}
                      disabled={isEvaluating}
                      className="px-8 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 font-semibold text-lg"
                    >
                      {isEvaluating
                        ? `Evaluating ${evaluationProgress.current}/${evaluationProgress.total}...`
                        : 'Evaluate'
                      }
                    </button>
                    {isEvaluating && (
                      <button
                        onClick={() => { cancelEvaluationRef.current = true; }}
                        className="px-6 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 font-semibold text-lg"
                        title="Stop the current evaluation and discard partial results"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                {isEvaluating && evaluationProgress.total > 0 && (
                  <div className="mt-4 flex justify-center">
                    <span className="text-sm font-semibold text-blue-700 animate-pulse">
                      {cancelEvaluationRef.current
                        ? `Stopping after current property (${evaluationProgress.current} of ${evaluationProgress.total})...`
                        : `Evaluating ${evaluationProgress.current} of ${evaluationProgress.total} properties...`
                      }
                    </span>
                  </div>
                )}
              </div>

              {/* Saved Result Sets */}
              {savedResultSets.length > 0 && (
                <div className="mt-4">
                  <div className="text-sm font-medium text-gray-700 text-center mb-2">Saved Result Sets</div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {savedResultSets.map(rs => {
                      const isEditingThis = editingChipId === rs.id;
                      const isActive = rs.id === activeResultSetId;
                      const commitEdit = async () => {
                        const next = (editingChipName || '').trim();
                        if (!next || next === rs.name) {
                          // Empty or unchanged → silently revert.
                          setEditingChipId(null);
                          setEditingChipName('');
                          return;
                        }
                        await handleRenameResultSet(rs.id, next);
                        setEditingChipId(null);
                        setEditingChipName('');
                      };
                      const cancelEdit = () => {
                        setEditingChipId(null);
                        setEditingChipName('');
                      };
                      return (
                        <div
                          key={rs.id}
                          className={`group flex items-center gap-1 border rounded px-3 py-1.5 ${isActive ? 'bg-blue-50 border-blue-400' : 'bg-gray-100 border-gray-300'}`}
                        >
                          {isEditingThis ? (
                            <input
                              autoFocus
                              type="text"
                              value={editingChipName}
                              onChange={e => setEditingChipName(e.target.value)}
                              onBlur={commitEdit}
                              onKeyDown={e => {
                                if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
                                else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
                              }}
                              className="text-sm font-medium text-blue-700 bg-white border border-blue-300 rounded px-1 py-0.5 outline-none focus:ring-1 focus:ring-blue-400 min-w-[140px]"
                            />
                          ) : (
                            <>
                              <button
                                onClick={() => handleLoadResultSet(rs.id)}
                                className="text-sm text-blue-700 hover:text-blue-900 hover:underline font-medium"
                                title={isActive ? 'Active set' : 'Load this result set'}
                              >
                                {rs.name}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingChipId(rs.id);
                                  setEditingChipName(rs.name || '');
                                }}
                                className="ml-1 text-gray-400 hover:text-gray-700 opacity-0 group-hover:opacity-100 transition-opacity"
                                title="Rename"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <span className="text-xs text-gray-500 ml-1">({new Date(rs.created_at).toLocaleDateString()})</span>
                          <button
                            onClick={() => handleDeleteResultSet(rs.id, rs.name)}
                            className="ml-2 text-red-400 hover:text-red-600 text-sm font-bold"
                            title="Delete this result set"
                          >
                            x
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* INLINE RESULTS - Show directly below search filters */}
            {evaluationResults && (
              <div ref={resultsRef} className="mt-6 bg-white border border-gray-300 rounded-lg p-4">
                {/* Summary Statistics */}
                <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                  <div className="grid grid-cols-4 gap-4 text-sm">
                    <div>
                      <span className="font-semibold text-gray-700">Total Evaluated:</span>
                      <span className="ml-2 text-gray-900">{evaluationResults.length} properties</span>
                    </div>
                    <div>
                      <span className="font-semibold text-red-700">No Comparables:</span>
                      <span className="ml-2 text-red-900 font-bold">
                        {evaluationResults.filter(r => r.comparables.length === 0).length} of {evaluationResults.length}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-green-700">With {minCompsForSuccess}+ Comps:</span>
                      <span className="ml-2 text-green-900 font-bold">
                        {evaluationResults.filter(r => r.comparables.length >= minCompsForSuccess).length} of {evaluationResults.length}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-blue-700">Set Aside:</span>
                      <span className="ml-2 text-blue-900 font-bold">
                        {savedEvaluations.length}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold text-gray-900">
                    Evaluation Results
                    {!showAllResults && setAsideSubjectIds.size > 0 && (
                      <span className="ml-2 text-sm font-normal text-gray-500">(showing remaining only)</span>
                    )}
                  </h3>
                  <div className="flex items-center gap-3">
                    {/* Show All / Show Remaining Toggle */}
                    {setAsideSubjectIds.size > 0 && (
                      <button
                        onClick={() => setShowAllResults(!showAllResults)}
                        className={`px-4 py-2 rounded text-sm font-medium border ${
                          showAllResults
                            ? 'bg-blue-50 text-blue-700 border-blue-300 hover:bg-blue-100'
                            : 'bg-gray-50 text-gray-700 border-gray-300 hover:bg-gray-100'
                        }`}
                      >
                        {showAllResults ? 'Show Remaining' : `Show All Results (${evaluationResults.length})`}
                      </button>
                    )}
                    {/* Minimum Comps Selector */}
                    <div className="flex items-center gap-2">
                      <label className="text-sm font-medium text-gray-700">Min Comps:</label>
                      <select
                        value={minCompsForSuccess}
                        onChange={(e) => setMinCompsForSuccess(parseInt(e.target.value))}
                        className="px-3 py-1.5 border border-gray-300 rounded text-sm"
                      >
                        <option value="1">1+</option>
                        <option value="2">2+</option>
                        <option value="3">3+</option>
                        <option value="4">4+</option>
                        <option value="5">5</option>
                      </select>
                    </div>
                    {/* Current Assessment source radio (synced with Detailed view) */}
                    <div className="flex items-center gap-2 px-3 py-1.5 border border-gray-300 rounded text-sm bg-white" title="Source for Current Assessment column. Persists per job and syncs with Detailed view.">
                      <span className="font-medium text-gray-700">Current Assmt:</span>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input type="radio" name="sales-assmt-src" value="mod" checked={assmtSource === 'mod'} onChange={() => updateAssmtSource('mod')} className="w-3 h-3" />
                        MOD
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input type="radio" name="sales-assmt-src" value="cama" checked={assmtSource === 'cama'} onChange={() => updateAssmtSource('cama')} className="w-3 h-3" />
                        CAMA
                      </label>
                    </div>
                    <button
                      onClick={handleSetAsideSuccessful}
                      disabled={!evaluationResults || selectedForSetAside.size === 0}
                      className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium"
                    >
                      Set Aside ({selectedForSetAside.size})
                    </button>
                    <button
                      onClick={handleSaveResultSet}
                      disabled={!evaluationResults || evaluationResults.length === 0}
                      className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium"
                    >
                      Save Result Set
                    </button>
                    <button
                      onClick={handleSaveToAppealLog}
                      disabled={!evaluationResults || evaluationResults.length === 0}
                      className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 disabled:opacity-50 text-sm font-medium flex items-center gap-2"
                    >
                      <Scale className="w-4 h-4" />
                      Save to Appeal Log
                    </button>
                  </div>
                </div>

                {/* Results Table - Legacy Format */}
                <div className="overflow-x-auto">
                  <table className="min-w-full border-collapse text-xs">
                    <thead className="bg-gray-100">
                      <tr>
                        {/* Set-Aside Checkbox */}
                        <th rowSpan="2" className="border border-gray-300 px-1 py-2 text-center font-semibold w-8">
                          <input
                            type="checkbox"
                            title="Select all / none for set-aside"
                            checked={evaluationResults && evaluationResults.filter(r => !setAsideSubjectIds.has(r.subject.id)).length > 0 && evaluationResults.filter(r => !setAsideSubjectIds.has(r.subject.id)).every(r => selectedForSetAside.has(r.subject.id))}
                            onChange={(e) => {
                              if (e.target.checked) {
                                const allIds = new Set(selectedForSetAside);
                                evaluationResults.forEach(r => {
                                  if (!setAsideSubjectIds.has(r.subject.id)) {
                                    allIds.add(r.subject.id);
                                  }
                                });
                                setSelectedForSetAside(allIds);
                              } else {
                                setSelectedForSetAside(new Set());
                              }
                            }}
                            className="cursor-pointer"
                          />
                        </th>
                        {/* Appellant Evidence indicator */}
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold" title="Click to open Detailed and review appellant evidence">App Evidence</th>
                        {/* Sent-to-Appeal-Log tracer — green check once the user has
                            pushed a snapshot for this subject from THIS result set. */}
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold" title="Tracer for which rows have been sent to the Appeal Log from this result set">Sent</th>
                        {/* Subject Property Info */}
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">VCS</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">Block</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">Lot</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">Qual</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">Location</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">TypeUse</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold">Style</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold bg-yellow-50">Current Asmt</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold bg-green-50">New Asmt</th>
                        <th rowSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold bg-blue-50">%Change</th>
                        {/* Comparable Columns */}
                        {[1, 2, 3, 4, 5].map(num => (
                          <th key={num} colSpan="2" className="border border-gray-300 px-2 py-2 text-center font-semibold bg-blue-50">
                            Comparable {num}
                          </th>
                        ))}
                      </tr>
                      <tr>
                        {/* Sub-headers for each comparable */}
                        {[1, 2, 3, 4, 5].map(num => (
                          <React.Fragment key={num}>
                            <th className="border border-gray-300 px-2 py-1 text-center text-xs font-medium">BLQ</th>
                            <th className="border border-gray-300 px-2 py-1 text-center text-xs font-medium">Adjusted Value</th>
                          </React.Fragment>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="bg-white">
                      {evaluationResults
                        .filter(r => showAllResults || !setAsideSubjectIds.has(r.subject.id))
                        .map((result, idx) => {
                        const isSetAside = setAsideSubjectIds.has(result.subject.id);
                        // Decode Type Use and Style codes
                        const typeUseDecoded = codeDefinitions
                          ? interpretCodes.getTypeName(result.subject, codeDefinitions, vendorType)
                          : result.subject.asset_type_use;
                        const styleDecoded = codeDefinitions
                          ? interpretCodes.getDesignName(result.subject, codeDefinitions, vendorType)
                          : result.subject.asset_design_style;

                        // Format decoded values with code
                        const typeUseDisplay = typeUseDecoded && typeUseDecoded !== result.subject.asset_type_use
                          ? `${result.subject.asset_type_use}-${typeUseDecoded}`
                          : result.subject.asset_type_use || '';
                        const styleDisplay = styleDecoded && styleDecoded !== result.subject.asset_design_style
                          ? `${result.subject.asset_design_style}-${styleDecoded}`
                          : result.subject.asset_design_style || '';

                        return (
                          <tr key={idx} className={`${isSetAside ? 'bg-blue-50 opacity-75' : (idx % 2 === 0 ? 'bg-white' : 'bg-gray-50')}`}>
                            {/* Set-Aside Checkbox */}
                            <td className="border border-gray-300 px-1 py-2 text-center">
                              {isSetAside ? (
                                <span title="Already set aside" className="text-blue-500">&#x2713;</span>
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={selectedForSetAside.has(result.subject.id)}
                                  onChange={(e) => {
                                    const updated = new Set(selectedForSetAside);
                                    if (e.target.checked) {
                                      updated.add(result.subject.id);
                                    } else {
                                      updated.delete(result.subject.id);
                                    }
                                    setSelectedForSetAside(updated);
                                  }}
                                  className="cursor-pointer"
                                  title="Include in set-aside"
                                />
                              )}
                            </td>
                            {/* Appellant Evidence Y/N badge */}
                            <td className="border border-gray-300 px-2 py-2 text-center">
                              {(() => {
                                const ev = appealEvidenceMap.get(result.subject.property_composite_key);
                                const hasAppeal = !!ev;
                                const hasEvidence = hasAppeal && ev.compsCount > 0;
                                const cls = hasEvidence
                                  ? 'bg-green-100 text-green-800 border-green-300'
                                  : hasAppeal
                                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                                    : 'bg-gray-100 text-gray-500 border-gray-300';
                                const label = hasEvidence
                                  ? `Y \u00b7 ${ev.compsCount}`
                                  : hasAppeal
                                    ? 'N'
                                    : '\u2014';
                                const titleText = hasEvidence
                                  ? `${ev.compsCount} appellant comp${ev.compsCount === 1 ? '' : 's'} on file \u2014 click to review`
                                  : hasAppeal
                                    ? 'Appeal on file but no evidence yet \u2014 click to add'
                                    : 'No appeal on file \u2014 click to draft evidence';
                                return (
                                  <button
                                    type="button"
                                    title={titleText}
                                    onClick={() => {
                                      setManualSubject({
                                        block: result.subject.property_block || '',
                                        lot: result.subject.property_lot || '',
                                        qualifier: result.subject.property_qualifier || ''
                                      });
                                      const newComps = [
                                        { block: '', lot: '', qualifier: '' },
                                        { block: '', lot: '', qualifier: '' },
                                        { block: '', lot: '', qualifier: '' },
                                        { block: '', lot: '', qualifier: '' },
                                        { block: '', lot: '', qualifier: '' }
                                      ];
                                      result.comparables.forEach((comp, ci) => {
                                        if (ci < 5) newComps[ci] = {
                                          block: comp.property_block || '',
                                          lot: comp.property_lot || '',
                                          qualifier: comp.property_qualifier || ''
                                        };
                                      });
                                      setManualComps(newComps);
                                      setManualEvaluationResult(result);
                                      setEditingResultIndex(idx);
                                      setDetailedEvidenceExpanded(true);
                                      setActiveSubTab('detailed');
                                    }}
                                    className={`inline-flex items-center justify-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${cls} hover:opacity-80 cursor-pointer`}
                                  >
                                    {label}
                                  </button>
                                );
                              })()}
                            </td>
                            {/* Sent-to-Appeal-Log tracer cell. Reads sent_to_appeal_log_at
                                directly off the in-memory result row so the badge updates
                                instantly after the Detailed export modal completes a send. */}
                            <td className="border border-gray-300 px-2 py-2 text-center text-xs">
                              {result.sent_to_appeal_log_at ? (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-green-100 text-green-800 border border-green-300 text-[11px] font-semibold"
                                  title={`Sent to Appeal Log on ${formatResultSetTimestamp(new Date(result.sent_to_appeal_log_at))}`}
                                >
                                  &#x2713; Sent
                                </span>
                              ) : (
                                <span className="text-gray-300">&mdash;</span>
                              )}
                            </td>
                            {/* Subject Property Info */}
                            <td className="border border-gray-300 px-2 py-2 text-center text-sm">
                              {result.subject.property_vcs}
                            </td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-sm font-medium">{result.subject.property_block}</td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-sm font-medium">{result.subject.property_lot}</td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-sm">{result.subject.property_qualifier || ''}</td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-xs max-w-xs">
                              <div className="truncate">{result.subject.property_location || ''}</div>
                              {(() => {
                                const ck = result.subject?.property_composite_key;
                                const dupes = ck ? crossSetDupes.get(ck) : null;
                                if (!dupes || dupes.length === 0) return null;
                                const mr = dupes[0];
                                const dateStr = mr.created_at ? formatResultSetTimestamp(new Date(mr.created_at)) : '';
                                return (
                                  <div
                                    className="mt-0.5 text-[10px] text-blue-600 flex items-center gap-0.5 justify-center cursor-pointer hover:text-blue-800"
                                    title={`Also in ${dupes.length} other result set${dupes.length > 1 ? 's' : ''}. Most recent: "${mr.name}" on ${dateStr}. Click to load that set.`}
                                    onClick={() => handleLoadResultSet(mr.id)}
                                  >
                                    <Info className="w-3 h-3 flex-shrink-0" />
                                    <span>Also in {dupes.length} other set{dupes.length > 1 ? 's' : ''} — “{mr.name}” {dateStr}</span>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-xs">{typeUseDisplay}</td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-xs">{styleDisplay}</td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-sm font-semibold bg-yellow-50" title={`Source: values_${assmtSource}_total`}>
                              ${getCurrentAssmt(result.subject).toLocaleString()}
                            </td>
                            <td
                              className="border border-gray-300 px-2 py-2 text-center text-sm font-bold bg-green-50 text-green-700 cursor-pointer hover:underline"
                              onClick={() => {
                                // Pre-populate subject and comps for detailed view
                                setManualSubject({
                                  block: result.subject.property_block || '',
                                  lot: result.subject.property_lot || '',
                                  qualifier: result.subject.property_qualifier || ''
                                });
                                // Pre-populate comps (up to 5)
                                const newComps = [
                                  { block: '', lot: '', qualifier: '' },
                                  { block: '', lot: '', qualifier: '' },
                                  { block: '', lot: '', qualifier: '' },
                                  { block: '', lot: '', qualifier: '' },
                                  { block: '', lot: '', qualifier: '' }
                                ];
                                result.comparables.forEach((comp, idx) => {
                                  if (idx < 5) {
                                    newComps[idx] = {
                                      block: comp.property_block || '',
                                      lot: comp.property_lot || '',
                                      qualifier: comp.property_qualifier || ''
                                    };
                                  }
                                });
                                setManualComps(newComps);
                                setManualEvaluationResult(result);
                                setEditingResultIndex(idx); // Track which result row is being edited
                                setActiveSubTab('detailed');
                              }}
                              title="Click to view detailed analysis"
                            >
                              {result.projectedAssessment ? `$${result.projectedAssessment.toLocaleString()}` : '-'}
                            </td>
                            <td className="border border-gray-300 px-2 py-2 text-center text-sm font-semibold bg-blue-50">
                              {(() => {
                                const currentAsmt = getCurrentAssmt(result.subject);
                                const newAsmt = result.projectedAssessment;
                                if (!newAsmt || currentAsmt === 0) return '-';
                                const changePercent = ((newAsmt - currentAsmt) / currentAsmt) * 100;
                                const color = changePercent > 0 ? 'text-green-700' : changePercent < 0 ? 'text-red-700' : 'text-gray-700';
                                return (
                                  <span className={color}>
                                    {changePercent > 0 ? '+' : ''}{changePercent.toFixed(2)}%
                                  </span>
                                );
                              })()}
                            </td>
                            {/* Comparables 1-5 */}
                            {[0, 1, 2, 3, 4].map(compIdx => {
                              const comp = result.comparables[compIdx];
                              if (!comp) {
                                return (
                                  <React.Fragment key={compIdx}>
                                    <td className="border border-gray-300 px-2 py-2 text-center text-xs text-red-600 font-semibold">NO COMPS</td>
                                    <td className="border border-gray-300 px-2 py-2 text-center text-xs text-red-600 font-semibold">$0</td>
                                  </React.Fragment>
                                );
                              }
                              // Format BLQ with / separator and preserve full values
                              const blqFormatted = `${comp.property_block}/${comp.property_lot}${comp.property_qualifier && comp.property_qualifier !== 'NONE' ? `/${comp.property_qualifier}` : ''}`;
                              const pinned = isCompPinned(result.subject?.id, comp.id);
                              const pinDisabled = !result.subject?.id || !comp.id || comp.isSubjectSale;

                              return (
                                <React.Fragment key={compIdx}>
                                  <td className={`border border-gray-300 px-2 py-2 text-center text-xs ${pinned ? 'bg-amber-50' : ''}`}>
                                    <div className="flex items-center justify-center gap-1">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (pinDisabled) return;
                                          toggleCompPin(result.subject.id, comp.id);
                                        }}
                                        disabled={pinDisabled}
                                        title={
                                          pinDisabled
                                            ? (comp.isSubjectSale ? 'Subject sale (always Comp #1)' : 'Pin unavailable')
                                            : (pinned ? 'Unpin (allow re-evaluation to replace)' : 'Pin this comp (always kept on re-evaluate)')
                                        }
                                        className={`p-0.5 rounded hover:bg-amber-100 ${pinned ? 'text-amber-600' : 'text-gray-300 hover:text-amber-500'} ${pinDisabled ? 'opacity-30 cursor-not-allowed' : ''}`}
                                      >
                                        {pinned
                                          ? <Pin className="w-3 h-3 fill-current" />
                                          : <Pin className="w-3 h-3" />}
                                      </button>
                                      <span>{blqFormatted}</span>
                                    </div>
                                  </td>
                                  <td className={`border border-gray-300 px-2 py-2 text-center text-xs font-semibold ${pinned ? 'bg-amber-50' : ''}`}>
                                    ${Math.round(comp.adjustedPrice || 0).toLocaleString()}
                                  </td>
                                </React.Fragment>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* ==================== VALUATION SUMMARY PANEL ==================== */}
                {(() => {
                  const successful = evaluationResults.filter(r => r.comparables.length >= minCompsForSuccess);
                  const skipped = evaluationResults.filter(r => r.comparables.length < minCompsForSuccess);

                  // Build class summary from successful evaluations
                  const classSummary = {};
                  let totalCurrentTotal = 0;
                  let totalNewValue = 0;

                  successful.forEach(r => {
                    const m4Class = r.subject.property_m4_class || 'Unknown';
                    if (!classSummary[m4Class]) classSummary[m4Class] = { count: 0, currentTotal: 0, newTotal: 0 };
                    classSummary[m4Class].count++;
                    const currentTotal = r.subject.values_mod_total || r.subject.values_cama_total || 0;
                    classSummary[m4Class].currentTotal += currentTotal;
                    classSummary[m4Class].newTotal += (r.projectedAssessment || 0);
                    totalCurrentTotal += currentTotal;
                    totalNewValue += (r.projectedAssessment || 0);
                  });

                  return (
                    <div className="mt-6 space-y-4">
                      {/* Skipped / Missing Comps */}
                      {skipped.length > 0 && (
                        <div className="bg-amber-50 border border-amber-300 rounded-lg p-4">
                          <h4 className="text-sm font-semibold text-amber-800 mb-2">
                            Skipped Properties ({skipped.length}) — Fewer than {minCompsForSuccess} comparable(s)
                          </h4>
                          <div className="max-h-40 overflow-y-auto">
                            <table className="min-w-full text-xs">
                              <thead>
                                <tr className="bg-amber-100">
                                  <th className="px-2 py-1 text-left">VCS</th>
                                  <th className="px-2 py-1 text-left">Block</th>
                                  <th className="px-2 py-1 text-left">Lot</th>
                                  <th className="px-2 py-1 text-left">Location</th>
                                  <th className="px-2 py-1 text-center">Comps Found</th>
                                  <th className="px-2 py-1 text-center">Current Asmt</th>
                                </tr>
                              </thead>
                              <tbody>
                                {skipped.map((r, idx) => (
                                  <tr key={idx} className="border-t border-amber-200">
                                    <td className="px-2 py-1">{r.subject.property_vcs}</td>
                                    <td className="px-2 py-1">{r.subject.property_block}</td>
                                    <td className="px-2 py-1">{r.subject.property_lot}</td>
                                    <td className="px-2 py-1">{r.subject.property_location}</td>
                                    <td className="px-2 py-1 text-center text-red-600 font-bold">{r.comparables.length}</td>
                                    <td className="px-2 py-1 text-center">${(r.subject.values_mod_total || r.subject.values_cama_total || 0).toLocaleString()}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Net Valuation Summary */}
                      <div className="bg-white border border-gray-300 rounded-lg p-4">
                        <h4 className="text-sm font-semibold text-gray-900 mb-3">
                          Projected Net Valuation Summary — CME Sales Comparison
                        </h4>
                        <div className="overflow-x-auto">
                          <table className="min-w-full text-xs border-collapse">
                            <thead>
                              <tr className="bg-gray-100">
                                <th className="border border-gray-300 px-3 py-2 text-left">Class</th>
                                <th className="border border-gray-300 px-3 py-2 text-center">Count</th>
                                <th className="border border-gray-300 px-3 py-2 text-right">Current Total</th>
                                <th className="border border-gray-300 px-3 py-2 text-right">New Projected</th>
                                <th className="border border-gray-300 px-3 py-2 text-right">Change</th>
                              </tr>
                            </thead>
                            <tbody>
                              {Object.entries(classSummary).sort((a, b) => a[0].localeCompare(b[0])).map(([cls, data]) => {
                                const change = data.currentTotal > 0 ? ((data.newTotal - data.currentTotal) / data.currentTotal * 100) : 0;
                                return (
                                  <tr key={cls} className="border-t">
                                    <td className="border border-gray-300 px-3 py-1 font-medium">{cls}</td>
                                    <td className="border border-gray-300 px-3 py-1 text-center">{data.count}</td>
                                    <td className="border border-gray-300 px-3 py-1 text-right">${data.currentTotal.toLocaleString()}</td>
                                    <td className="border border-gray-300 px-3 py-1 text-right font-semibold">${data.newTotal.toLocaleString()}</td>
                                    <td className={`border border-gray-300 px-3 py-1 text-right font-semibold ${change > 0 ? 'text-green-700' : change < 0 ? 'text-red-700' : ''}`}>
                                      {change > 0 ? '+' : ''}{change.toFixed(2)}%
                                    </td>
                                  </tr>
                                );
                              })}
                              <tr className="bg-gray-100 font-bold">
                                <td className="border border-gray-300 px-3 py-2">Total</td>
                                <td className="border border-gray-300 px-3 py-2 text-center">{successful.length}</td>
                                <td className="border border-gray-300 px-3 py-2 text-right">${totalCurrentTotal.toLocaleString()}</td>
                                <td className="border border-gray-300 px-3 py-2 text-right">${totalNewValue.toLocaleString()}</td>
                                <td className={`border border-gray-300 px-3 py-2 text-right ${totalCurrentTotal > 0 && ((totalNewValue - totalCurrentTotal) / totalCurrentTotal * 100) > 0 ? 'text-green-700' : 'text-red-700'}`}>
                                  {totalCurrentTotal > 0 ? `${((totalNewValue - totalCurrentTotal) / totalCurrentTotal * 100) > 0 ? '+' : ''}${((totalNewValue - totalCurrentTotal) / totalCurrentTotal * 100).toFixed(2)}%` : '-'}
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        {/* Export Buttons */}
                        <div className="mt-4 flex gap-3 justify-end">
                          <button
                            onClick={() => handleCreateUpdate(successful)}
                            disabled={successful.length === 0}
                            className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 text-sm font-medium flex items-center gap-2"
                          >
                            <Upload className="w-4 h-4" />
                            Create Update
                          </button>
                          <button
                            onClick={() => handleBuildFinalRoster(successful, skipped)}
                            disabled={successful.length === 0}
                            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-sm font-medium flex items-center gap-2"
                          >
                            <FileText className="w-4 h-4" />
                            Build Final Roster
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

              </div>
            )}

            {/* SET-ASIDE RESULTS - Show only when no active results but saved evaluations exist (e.g. after page refresh) */}
            {!evaluationResults && savedEvaluations.length > 0 && (
              <div className="mt-6 bg-white border border-blue-300 rounded-lg p-4">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold text-blue-900">
                    Set-Aside Results ({savedEvaluations.length} properties)
                  </h3>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={handleSaveSetAsideToAppealLog}
                      className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-700 text-sm font-medium flex items-center gap-2"
                    >
                      <Scale className="w-4 h-4" />
                      Save to Appeal Log
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full border-collapse text-xs">
                    <thead className="bg-blue-50">
                      <tr>
                        <th className="border border-gray-300 px-2 py-2 text-center font-semibold">PAMS</th>
                        <th className="border border-gray-300 px-2 py-2 text-center font-semibold">Address</th>
                        <th className="border border-gray-300 px-2 py-2 text-center font-semibold"># Comps</th>
                        <th className="border border-gray-300 px-2 py-2 text-center font-semibold bg-green-50">Projected Assessment</th>
                        <th className="border border-gray-300 px-2 py-2 text-center font-semibold">Saved At</th>
                        <th className="border border-gray-300 px-2 py-2 text-center font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {savedEvaluations.map((evaluation) => (
                        <tr key={evaluation.id} className="hover:bg-blue-50">
                          <td className="border border-gray-300 px-2 py-1.5 text-center font-mono text-xs">
                            {evaluation.subject_pams || '-'}
                          </td>
                          <td className="border border-gray-300 px-2 py-1.5 text-left max-w-xs truncate">
                            {evaluation.subject_address || '-'}
                          </td>
                          <td className="border border-gray-300 px-2 py-1.5 text-center">
                            {evaluation.comparables ? evaluation.comparables.length : 0}
                          </td>
                          <td className="border border-gray-300 px-2 py-1.5 text-center font-semibold text-green-700 bg-green-50">
                            ${(Math.round((evaluation.projected_assessment || 0) / 100) * 100).toLocaleString()}
                          </td>
                          <td className="border border-gray-300 px-2 py-1.5 text-center text-gray-500">
                            {evaluation.created_at
                              ? new Date(evaluation.created_at).toLocaleString()
                              : '-'}
                          </td>
                          <td className="border border-gray-300 px-2 py-1.5 text-center">
                            <button
                              onClick={() => handleRemoveFromSetAside(evaluation.id)}
                              className="text-red-500 hover:text-red-700 text-xs font-medium"
                              title="Remove from set-aside"
                            >
                              <X className="w-3.5 h-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}


        {/* DETAILED TAB */}
        {activeSubTab === 'detailed' && (
          <div className="space-y-6">
            {/* Appellant Evidence Panel — always shown when a subject is evaluated.
                If no appeal_log row exists yet, runs in DRAFT mode (collapsed by default) and
                INSERTs a stub appeal_log row on save so the official appeal list can later merge
                in via property_composite_key. */}
            {manualEvaluationResult?.subject && (() => {
              const subj = manualEvaluationResult.subject;
              const hasAppeal = !!detailedAppealRow;
              const panelAppeal = hasAppeal ? detailedAppealRow : {
                job_id: jobData?.id,
                property_composite_key: subj.property_composite_key,
                property_block: subj.property_block,
                property_lot: subj.property_lot,
                property_qualifier: subj.property_qualifier || '',
                property_location: subj.property_location || '',
                appeal_year: jobData?.end_date ? new Date(jobData.end_date).getFullYear() : new Date().getFullYear(),
                appellant_comps: null,
                farm_mode: subj.property_m4_class === '3A'
              };
              const expanded = detailedEvidenceExpanded === null
                ? hasAppeal
                : detailedEvidenceExpanded;
              const compsCount = Array.isArray(detailedAppealRow?.appellant_comps)
                ? detailedAppealRow.appellant_comps.length
                : 0;
              return (
                <div className={`rounded-lg border ${hasAppeal ? 'border-blue-300 bg-blue-50' : 'border-amber-300 bg-amber-50'}`}>
                  <button
                    type="button"
                    onClick={() => setDetailedEvidenceExpanded(!expanded)}
                    className="w-full flex justify-between items-center px-4 py-2 text-left"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-bold text-gray-900">Appellant Evidence Comps</span>
                      {hasAppeal ? (
                        <span className="px-2 py-0.5 text-[10px] font-semibold text-blue-900 bg-blue-100 border border-blue-300 rounded">
                          {`Appeal #${detailedAppealRow.appeal_number || '\u2014'} \u00b7 ${compsCount > 0 ? `${compsCount} comp${compsCount === 1 ? '' : 's'} on file` : 'no comps yet'}`}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900 bg-amber-100 border border-amber-300 rounded">
                          {detailedAppealLoading ? 'Checking for appeal\u2026' : 'No appeal synced \u2014 click to draft'}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-gray-600">{expanded ? 'Hide \u25b2' : 'Show \u25bc'}</span>
                  </button>
                  {expanded && (
                    <div className="border-t border-gray-200 bg-white">
                      <AppellantEvidencePanel
                        appeal={panelAppeal}
                        jobData={jobData}
                        marketLandData={marketLandData}
                        properties={properties}
                        tenantConfig={tenantConfig}
                        mode="inline"
                        onSaved={(updatedAppeal) => setDetailedAppealRow(updatedAppeal)}
                        onPromoteComp={(compProp) => {
                          if (!compProp) return;
                          const block = String(compProp.property_block || '').trim();
                          const lot = String(compProp.property_lot || '').trim();
                          const qualifier = String(compProp.property_qualifier || '').trim();
                          if (!block || !lot) {
                            alert('Cannot promote: missing block/lot on comp.');
                            return;
                          }
                          const dup = manualComps.some(c =>
                            String(c.block || '').trim() === block &&
                            String(c.lot || '').trim() === lot &&
                            String(c.qualifier || '').trim() === qualifier
                          );
                          if (dup) {
                            alert(`Comp ${block}-${lot}${qualifier ? '-' + qualifier : ''} is already in the CME grid.`);
                            return;
                          }
                          const emptyIdx = manualComps.findIndex(c => !c.block && !c.lot && !c.qualifier);
                          if (emptyIdx === -1) {
                            alert('All 5 comp slots are filled. Clear one before promoting another comp.');
                            return;
                          }
                          const newComps = [...manualComps];
                          newComps[emptyIdx] = { block, lot, qualifier };
                          setManualComps(newComps);
                          setTimeout(() => {
                            const el = document.querySelector('[data-cme-manual-entry]');
                            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }, 50);
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Header with Manual Entry Info */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
              <h3 className="font-semibold text-blue-900 mb-2">Manual Property Evaluation</h3>
              <p className="text-sm text-blue-700">
                {editingResultIndex !== null
                  ? 'Modify the subject and comparables below, then click "Evaluate and Update" to save your changes.'
                  : 'Enter BLQ (Block/Lot/Qualifier) info below to fetch properties and run an appraisal evaluation without using the Search tab.'}
              </p>
              {(() => {
                const ck = manualEvaluationResult?.subject?.property_composite_key;
                const dupes = ck ? crossSetDupes.get(ck) : null;
                if (!dupes || dupes.length === 0) return null;
                const mr = dupes[0];
                const dateStr = mr.created_at ? formatResultSetTimestamp(new Date(mr.created_at)) : '';
                return (
                  <div className="mt-2 flex items-start gap-1.5 text-xs text-blue-700">
                    <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                    <span>
                      Also in {dupes.length} other result set{dupes.length > 1 ? 's' : ''} — most recent:{' '}
                      <button
                        type="button"
                        className="underline hover:text-blue-900 font-medium"
                        onClick={() => { handleLoadResultSet(mr.id); setActiveSubTab('search'); }}
                      >
                        &ldquo;{mr.name}&rdquo; on {dateStr}
                      </button>
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Adjustment Bracket - mirrors Search & Results selection (shared compFilters state).
                Lets the user pick a different bracket (default or custom) and re-evaluate without
                bouncing back to Search & Results. */}
            <div className="bg-white border border-gray-300 rounded-lg p-4">
              <div className="flex justify-center items-center gap-4 flex-wrap">
                <label className="text-sm font-medium text-gray-700">Adjustment Bracket</label>
                <select
                  value={compFilters.adjustmentBracket || ''}
                  onChange={(e) => {
                    const newValue = e.target.value;
                    setCompFilters(prev => ({
                      ...prev,
                      adjustmentBracket: newValue,
                      autoAdjustment: newValue === 'auto'
                    }));
                  }}
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded w-64"
                >
                  <option value="">Select bracket...</option>
                  <option value="auto">Auto (based on mapping)</option>
                  <optgroup label="Default Brackets">
                    {CME_BRACKETS.map((bracket, idx) => (
                      <option key={idx} value={`bracket_${idx}`}>{bracket.label}</option>
                    ))}
                  </optgroup>
                  {customBrackets.length > 0 && (
                    <optgroup label="Custom Brackets">
                      {customBrackets.map((bracket) => (
                        <option key={bracket.bracket_id} value={bracket.bracket_id}>{bracket.bracket_name}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <label className="flex items-center gap-1 text-sm whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={compFilters.adjustmentBracket === 'auto'}
                    onChange={(e) => {
                      setCompFilters(prev => ({
                        ...prev,
                        adjustmentBracket: e.target.checked ? 'auto' : '',
                        autoAdjustment: e.target.checked
                      }));
                    }}
                    className="rounded"
                  />
                  <span className="text-gray-700">Auto</span>
                </label>
                <span className="text-xs text-gray-500 ml-2">
                  Tweak the bracket and re-run the manual evaluation to compare different adjustment scales.
                </span>
              </div>
            </div>

            {/* Manual Entry Grid */}
            <div data-cme-manual-entry className="bg-white border-2 border-gray-300 rounded-lg overflow-hidden">
              <div className="bg-gray-100 px-4 py-3 border-b border-gray-300 flex items-center justify-between gap-3">
                <h4 className="font-semibold text-gray-900">Property Entry</h4>
                <button
                  type="button"
                  onClick={() => {
                    setCompBrowserSelected([]);
                    setCompBrowserSearch('');
                    setCompBrowserOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700"
                  title="Browse the sales pool and load comps without leaving Detailed"
                >
                  <List className="w-3.5 h-3.5" />
                  Browse Comps from Sales Pool
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="bg-gray-100 border-b-2 border-gray-300">
                      <th className="px-3 py-2 text-left font-semibold text-gray-700"></th>
                      <th className="px-3 py-2 text-center font-semibold bg-yellow-50">Subject</th>
                      <th className="px-3 py-2 text-center font-semibold bg-blue-50 border-l border-gray-300">Comparable 1</th>
                      <th className="px-3 py-2 text-center font-semibold bg-blue-50 border-l border-gray-300">Comparable 2</th>
                      <th className="px-3 py-2 text-center font-semibold bg-blue-50 border-l border-gray-300">Comparable 3</th>
                      <th className="px-3 py-2 text-center font-semibold bg-blue-50 border-l border-gray-300">Comparable 4</th>
                      <th className="px-3 py-2 text-center font-semibold bg-blue-50 border-l border-gray-300">Comparable 5</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {/* Block */}
                    <tr className="border-t border-gray-200">
                      <td className="px-3 py-2 font-medium text-gray-700">Block</td>
                      <td className="px-3 py-2 text-center bg-yellow-50">
                        <input
                          type="text"
                          value={manualSubject.block}
                          onChange={(e) => setManualSubject(prev => ({ ...prev, block: e.target.value }))}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-center text-xs"
                          placeholder="Block"
                          tabIndex={1}
                        />
                      </td>
                      {manualComps.map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 border-l border-gray-300">
                          <input
                            type="text"
                            value={comp.block}
                            onChange={(e) => {
                              const newComps = [...manualComps];
                              newComps[idx] = { ...newComps[idx], block: e.target.value };
                              setManualComps(newComps);
                            }}
                            className="w-full px-2 py-1 border border-gray-300 rounded text-center text-xs"
                            placeholder="Block"
                            tabIndex={4 + (idx * 3)}
                          />
                        </td>
                      ))}
                    </tr>

                    {/* Lot */}
                    <tr className="border-t border-gray-200">
                      <td className="px-3 py-2 font-medium text-gray-700">Lot</td>
                      <td className="px-3 py-2 text-center bg-yellow-50">
                        <input
                          type="text"
                          value={manualSubject.lot}
                          onChange={(e) => setManualSubject(prev => ({ ...prev, lot: e.target.value }))}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-center text-xs"
                          placeholder="Lot"
                          tabIndex={2}
                        />
                      </td>
                      {manualComps.map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 border-l border-gray-300">
                          <input
                            type="text"
                            value={comp.lot}
                            onChange={(e) => {
                              const newComps = [...manualComps];
                              newComps[idx] = { ...newComps[idx], lot: e.target.value };
                              setManualComps(newComps);
                            }}
                            className="w-full px-2 py-1 border border-gray-300 rounded text-center text-xs"
                            placeholder="Lot"
                            tabIndex={5 + (idx * 3)}
                          />
                        </td>
                      ))}
                    </tr>

                    {/* Qualifier */}
                    <tr className="border-t border-gray-200">
                      <td className="px-3 py-2 font-medium text-gray-700">Qual</td>
                      <td className="px-3 py-2 text-center bg-yellow-50">
                        <input
                          type="text"
                          value={manualSubject.qualifier}
                          onChange={(e) => setManualSubject(prev => ({ ...prev, qualifier: e.target.value }))}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-center text-xs"
                          placeholder="Qual"
                          tabIndex={3}
                        />
                      </td>
                      {manualComps.map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 border-l border-gray-300">
                          <input
                            type="text"
                            value={comp.qualifier}
                            onChange={(e) => {
                              const newComps = [...manualComps];
                              newComps[idx] = { ...newComps[idx], qualifier: e.target.value };
                              setManualComps(newComps);
                            }}
                            className="w-full px-2 py-1 border border-gray-300 rounded text-center text-xs"
                            placeholder="Qual"
                            tabIndex={6 + (idx * 3)}
                          />
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Action Buttons */}
              <div className="bg-gray-50 px-4 py-3 flex items-center justify-between border-t border-gray-300">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => handleManualEvaluate(false)}
                    disabled={isManualEvaluating}
                    className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 font-medium text-sm"
                  >
                    {isManualEvaluating ? 'Evaluating...' : 'Evaluate'}
                  </button>
                  <button
                    onClick={() => handleManualEvaluate(true)}
                    disabled={isManualEvaluating}
                    className="px-4 py-2 bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-50 font-medium text-sm"
                    title={activeResultSetId
                      ? `Recalculates this row, syncs it back to Search & Results, and saves to "${activeResultSetName}".`
                      : 'Recalculates this row and syncs it back to Search & Results.'}
                  >
                    {isManualEvaluating ? 'Evaluating...' : 'Evaluate and update'}
                  </button>
                  {activeResultSetId && (
                    <span
                      className="text-xs text-gray-600 italic"
                      title="Updates the saved result set you opened from."
                    >
                      Updates saved set: <span className="font-medium text-gray-800 not-italic">{activeResultSetName}</span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleClearManualComps}
                    className="px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded hover:bg-gray-50 font-medium text-sm"
                  >
                    Clear Comps
                  </button>
                </div>
              </div>
            </div>

            {/* Results Section (if evaluation has been run) */}
            {manualEvaluationResult && (
              <div ref={detailedResultsRef}>
                <DetailedAppraisalGrid
                  result={manualEvaluationResult}
                  jobData={jobData}
                  codeDefinitions={codeDefinitions}
                  vendorType={vendorType}
                  adjustmentGrid={adjustmentGrid}
                  compFilters={compFilters}
                  cmeBrackets={CME_BRACKETS}
                  customBrackets={customBrackets}
                  isJobContainerLoading={isJobContainerLoading}
                  allProperties={properties}
                  marketLandData={marketLandData}
                  tenantConfig={tenantConfig}
                  activeResultSetId={activeResultSetId}
                  manualSalesOverrides={manualSalesData}
                  onSentToAppealLog={async (subject) => {
                    // Rich's "did I do this one yet?" tracer. When the user
                    // successfully sends a Detailed snapshot to Appeal Log,
                    // stamp the matching result row in evaluationResults so
                    // Search & Results shows a green Sent badge, and persist
                    // back to the active result set so the badge survives
                    // reloads. Scoped to the active set on purpose so a later
                    // fresh chip starts clean (e.g., fall added-assessment run).
                    if (!subject) return;
                    const ts = new Date().toISOString();
                    const key = subject.property_composite_key
                      || `${subject.property_block}|${subject.property_lot}|${subject.property_qualifier || ''}`;
                    let nextResults = null;
                    setEvaluationResults((prev) => {
                      if (!prev) return prev;
                      nextResults = prev.map((r) => {
                        const rKey = r.subject?.property_composite_key
                          || `${r.subject?.property_block}|${r.subject?.property_lot}|${r.subject?.property_qualifier || ''}`;
                        if (rKey === key) {
                          return { ...r, sent_to_appeal_log_at: ts };
                        }
                        return r;
                      });
                      return nextResults;
                    });
                    if (activeResultSetId && nextResults) {
                      try {
                        const serialized = nextResults.map(r => ({
                          ...r,
                          subject: r.subject || null,
                          comps: r.comps || []
                        }));
                        await supabase
                          .from('job_cme_result_sets')
                          .update({ results: serialized, updated_at: ts })
                          .eq('id', activeResultSetId);
                        await loadSavedResultSets();
                      } catch (err) {
                        console.warn('Failed to persist Sent-to-Appeal-Log tracer:', err);
                      }
                    }
                  }}
                  onSalesSwapped={(compositeKey, patch) => {
                    // Patch the in-memory properties array so the next
                    // handleManualEvaluate run sees the swapped sale fields.
                    // (The DB has already been updated by the swap modal.)
                    const target = properties.find(p => p.property_composite_key === compositeKey);
                    if (target) {
                      Object.assign(target, patch);
                    }
                    // Re-run the evaluation. Pass syncToResults=true so the
                    // swap propagates everywhere it logically should:
                    //   - Sandbox (no editingResultIndex): just updates the
                    //     in-grid preview — nothing to sync, no-op for the
                    //     persistence branch.
                    //   - Editing a Search & Results row: that row updates.
                    //   - Active saved set loaded: also auto-persists to
                    //     job_cme_result_sets.
                    handleManualEvaluate(true);
                  }}
                  onGeocodeSaved={(compositeKey, patch) => {
                    // Patch the in-memory properties array so coordinates persist
                    // when navigating between properties. The DB has already been
                    // updated by GeocodeStatusChip.
                    const target = properties.find(p => p.property_composite_key === compositeKey);
                    if (target) {
                      Object.assign(target, patch);
                    }
                  }}
                />
              </div>
            )}

            {/* COMP BROWSER MODAL — pick comps from the sales pool without leaving Detailed.
                Default view = green (included) sales only. Toggle to see the full pool with
                the same green/yellow/red coloring used in Sales Pool. Selection cap respects
                empty slots in manualComps; already-loaded comps are disabled. */}
            {compBrowserOpen && (() => {
              const normPart = (v) => String(v == null ? '' : v).trim().toUpperCase();
              const slotKey = (s) => `${normPart(s.block)}|${normPart(s.lot)}|${normPart(s.qualifier)}`;
              const propKey = (p) => `${normPart(p.property_block)}|${normPart(p.property_lot)}|${normPart(p.property_qualifier)}`;
              const loadedKeys = new Set(
                manualComps.filter(c => c.block && c.lot).map(slotKey)
              );
              const emptySlots = manualComps.filter(c => !c.block && !c.lot).length;

              // Source set: green-only by default, full pool when "Show all" is on.
              const baseRows = compBrowserShowAll
                ? salesPoolEntries
                : salesPoolEntries.filter(e => e._included);

              // Apply shared filter chips (same as Sales Pool) plus the local search box.
              let rows = baseRows;
              if (poolFilterVCS.length > 0) rows = rows.filter(p => poolFilterVCS.includes(p.property_vcs));
              if (poolFilterType.length > 0) rows = rows.filter(p => poolFilterType.includes(p.asset_type_use));
              if (poolFilterStyle.length > 0) rows = rows.filter(p => poolFilterStyle.includes(p.asset_design_style));
              if (poolFilterModel.length > 0) rows = rows.filter(p => poolFilterModel.includes(p.asset_model));
              if (poolFilterMisc.length > 0) rows = rows.filter(p => getMiscCodes(p, vendorType).some(c => poolFilterMisc.includes(c)));
              if (poolFilterView.length > 0) rows = rows.filter(p => poolFilterView.includes(p.asset_view));
              // Beds/baths resolve through the aggregated index so the value filtered on, the
              // value sorted on, and the value rendered are all the one Detailed reports.
              const EMPTY_BED_BATH = { beds: 0, baths: 0 };
              const bedBathFor = (p) => {
                return compBrowserBedBath.map.get(compBrowserBedBath.baseKeyOf(p)) || EMPTY_BED_BATH;
              };
              const formatBaths = (v) => (v % 1 === 0 ? String(v) : v.toFixed(1));
              if (poolFilterBeds.length > 0) {
                rows = rows.filter(p => poolFilterBeds.includes(bedBathFor(p).beds));
              }
              if (compBrowserSearch.trim()) {
                const q = compBrowserSearch.trim().toLowerCase();
                rows = rows.filter(p =>
                  (p.property_block || '').toLowerCase().includes(q) ||
                  (p.property_lot || '').toLowerCase().includes(q) ||
                  (p.property_location || '').toLowerCase().includes(q)
                );
              }

              // Radius filter — only applies if subject is geocoded AND user entered a radius.
              const subjectForBrowser = manualEvaluationResult?.subject;
              const subjLat = parseFloat(subjectForBrowser?.property_latitude);
              const subjLng = parseFloat(subjectForBrowser?.property_longitude);
              const subjectGeocoded = Number.isFinite(subjLat) && Number.isFinite(subjLng);
              const radiusMiles = parseFloat(compBrowserRadius);
              const radiusActive = subjectGeocoded && Number.isFinite(radiusMiles) && radiusMiles > 0;

              // Decorate each row with its distance (when computable) so we can
              // both filter and surface it in the table for context.
              rows = rows.map(p => {
                const cLat = parseFloat(p.property_latitude);
                const cLng = parseFloat(p.property_longitude);
                const compGeocoded = Number.isFinite(cLat) && Number.isFinite(cLng);
                const _distance = subjectGeocoded && compGeocoded
                  ? distanceMiles([subjLat, subjLng], [cLat, cLng])
                  : null;
                return { ...p, _distance };
              });

              if (radiusActive) {
                rows = rows.filter(p => p._distance != null && p._distance <= radiusMiles);
              }

              // Sortable columns. Each entry maps a column key to the value extractor
              // used for comparison; missing values sort last regardless of direction.
              const sortAccessors = {
                vcs: (p) => p.property_vcs || '',
                block: (p) => p.property_block || '',
                lot: (p) => p.property_lot || '',
                qual: (p) => p.property_qualifier || '',
                class: (p) => p.property_m4_class || '',
                location: (p) => p.property_location || '',
                sales_date: (p) => p.sales_date || '',
                sales_price: (p) => Number(p.sales_price) || 0,
                nu: (p) => displaySalesNu(p, ''),
                type_use: (p) => (p.asset_type_use ? (getCodeLabel('typeUse', p.asset_type_use) || p.asset_type_use) : ''),
                style: (p) => (p.asset_design_style ? (getCodeLabel('style', p.asset_design_style) || p.asset_design_style) : ''),
                model: (p) => p.asset_model || '',
                misc: (p) => getMiscCodes(p, vendorType).join(', '),
                year_built: (p) => Number(p.asset_year_built) || 0,
                sfla: (p) => Number(getAdjustedSFLA(p)) || 0,
                ppsf: (p) => {
                  const adj = Number(getAdjustedSFLA(p)) || 0;
                  return p.sales_price && adj > 0 ? p.sales_price / adj : 0;
                },
                beds: (p) => bedBathFor(p).beds,
                baths: (p) => bedBathFor(p).baths,
                int_cond: (p) => p.asset_int_cond || '',
              };
              const numericKeys = new Set(['sales_price', 'sfla', 'ppsf', 'year_built', 'beds', 'baths']);
              // Block / lot / qualifier are stored as strings but should sort
              // naturally (e.g. "2" before "10", "10" before "101") rather than
              // lexicographically.
              const naturalKeys = new Set(['block', 'lot', 'qual']);
              const sortKey = compBrowserSort.key;
              const sortDir = compBrowserSort.dir === 'asc' ? 1 : -1;
              const accessor = sortAccessors[sortKey] || sortAccessors.sales_date;
              rows = [...rows].sort((a, b) => {
                const av = accessor(a);
                const bv = accessor(b);
                const aMissing = av === '' || av === 0 || av == null;
                const bMissing = bv === '' || bv === 0 || bv == null;
                if (aMissing && !bMissing) return 1;
                if (!aMissing && bMissing) return -1;
                if (numericKeys.has(sortKey)) return (av - bv) * sortDir;
                if (naturalKeys.has(sortKey)) {
                  return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * sortDir;
                }
                return String(av).localeCompare(String(bv)) * sortDir;
              });

              const toggleSort = (key) => {
                setCompBrowserSort(prev => prev.key === key
                  ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                  : { key, dir: numericKeys.has(key) || key === 'sales_date' ? 'desc' : 'asc' });
              };
              const sortIndicator = (key) => compBrowserSort.key === key
                ? (compBrowserSort.dir === 'asc' ? ' ▲' : ' ▼')
                : '';

              const selectedSet = new Set(compBrowserSelected);
              const remainingCapacity = Math.max(0, emptySlots - selectedSet.size);

              const toggleSelect = (key, alreadyLoaded) => {
                if (alreadyLoaded) return;
                setCompBrowserSelected(prev => {
                  if (prev.includes(key)) return prev.filter(k => k !== key);
                  if (prev.length >= emptySlots) return prev; // cap enforced
                  return [...prev, key];
                });
              };

              const handleResetFilters = () => {
                setCompFilters(prev => ({
                  ...prev,
                  salesDateStart: cspDateRange.start,
                  salesDateEnd: cspDateRange.end,
                  salesCodes: []
                }));
                setStagedDateStart(cspDateRange.start);
                setStagedDateEnd(cspDateRange.end);
                setStagedSearch('');
                setSalesPoolSearch('');
                setPoolFilterVCS([]);
                setPoolFilterType([]);
                setPoolFilterStyle([]);
                setPoolFilterModel([]);
                setPoolFilterMisc([]);
                setPoolFilterView([]);
                setPoolFilterBeds([]);
                setCompBrowserSearch('');
                setCompBrowserRadius('');
              };

              const handleClearAllComps = () => {
                if (manualComps.every(c => !c.block && !c.lot)) return;
                if (!window.confirm('Clear all 5 comp slots and start fresh? Subject is preserved.')) return;
                setManualComps([
                  { block: '', lot: '', qualifier: '' },
                  { block: '', lot: '', qualifier: '' },
                  { block: '', lot: '', qualifier: '' },
                  { block: '', lot: '', qualifier: '' },
                  { block: '', lot: '', qualifier: '' }
                ]);
                setCompBrowserSelected([]);
              };

              const handleAddSelected = () => {
                if (compBrowserSelected.length === 0) return;
                const next = [...manualComps];
                const emptyIdxs = next
                  .map((c, i) => (!c.block && !c.lot) ? i : -1)
                  .filter(i => i >= 0);
                compBrowserSelected.forEach((key, i) => {
                  if (i >= emptyIdxs.length) return;
                  const sale = salesPoolEntries.find(e => e._poolKey === key);
                  if (!sale) return;
                  next[emptyIdxs[i]] = {
                    block: String(sale.property_block || '').trim(),
                    lot: String(sale.property_lot || '').trim(),
                    qualifier: String(sale.property_qualifier || '').trim()
                  };
                });
                setManualComps(next);
                setCompBrowserSelected([]);
                setCompBrowserOpen(false);
              };

              return (
                <div
                  style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    zIndex: 50,
                    backgroundColor: 'rgba(0,0,0,0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 16,
                  }}
                  onClick={() => setCompBrowserOpen(false)}
                >
                  <div
                    style={{
                      backgroundColor: '#fff',
                      borderRadius: 8,
                      boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                      width: '95vw',
                      maxWidth: 1280,
                      height: '85vh',
                      display: 'flex',
                      flexDirection: 'column',
                      overflow: 'hidden',
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Header */}
                    <div
                      className="px-5 py-3 border-b border-gray-200 bg-gray-50"
                      style={{
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 16,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                        <h3 className="text-base font-semibold text-gray-900">Browse Comps from Sales Pool</h3>
                        <p className="text-xs text-gray-600 mt-0.5">
                          {emptySlots} of 5 slots open · {selectedSet.size} selected · {remainingCapacity} more allowed
                        </p>
                        {subjectForBrowser && (() => {
                          const subjStyle = subjectForBrowser.asset_design_style
                            ? (getCodeLabel('style', subjectForBrowser.asset_design_style) || subjectForBrowser.asset_design_style)
                            : null;
                          const subjType = subjectForBrowser.asset_type_use
                            ? (getCodeLabel('typeUse', subjectForBrowser.asset_type_use) || subjectForBrowser.asset_type_use)
                            : null;
                          const subjIntCondCode = subjectForBrowser.asset_int_cond || '';
                          const subjIntCondName = subjIntCondCode && codeDefinitions
                            ? (interpretCodes.getInteriorConditionName(subjectForBrowser, codeDefinitions, vendorType) || '')
                            : '';
                          const subjIntCond = subjIntCondCode
                            ? (subjIntCondName ? `${subjIntCondCode} (${subjIntCondName})` : subjIntCondCode)
                            : null;
                          const chips = [
                            { label: 'VCS', value: subjectForBrowser.property_vcs },
                            { label: 'Type/Use', value: subjType },
                            { label: 'Style', value: subjStyle },
                            { label: 'Model', value: subjectForBrowser.asset_model },
                            { label: 'SFLA', value: (() => {
                              const adj = Number(getAdjustedSFLA(subjectForBrowser)) || 0;
                              return adj > 0 ? `${adj.toLocaleString()} sf` : null;
                            })() },
                            { label: 'Yr Built', value: subjectForBrowser.asset_year_built },
                            { label: 'Int. Cond.', value: subjIntCond },
                          ].filter(c => c.value != null && c.value !== '');
                          if (chips.length === 0) return null;
                          return (
                            <div
                              style={{
                                marginTop: 6,
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                gap: 6,
                                fontSize: 11,
                              }}
                              title="Subject snapshot — for quick reference while picking comps"
                            >
                              <span style={{ fontWeight: 600, color: '#374151' }}>Subject:</span>
                              {chips.map(c => (
                                <span
                                  key={c.label}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '2px 8px',
                                    backgroundColor: '#FEF3C7',
                                    border: '1px solid #FDE68A',
                                    borderRadius: 9999,
                                    color: '#92400E',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <span style={{ fontWeight: 600 }}>{c.label}:</span>
                                  <span>{c.value}</span>
                                </span>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <label
                          className="text-sm text-gray-700 cursor-pointer"
                          style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
                        >
                          <input
                            type="checkbox"
                            checked={compBrowserShowAll}
                            onChange={(e) => setCompBrowserShowAll(e.target.checked)}
                            className="rounded"
                          />
                          Show all sales (not just included)
                        </label>
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="px-2.5 py-1 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-100"
                          title="Clear all filters (date range, codes, VCS, Type/Use, Style, View, search). These filters are shared with Sales Pool."
                        >
                          Reset Filters
                        </button>
                        <button
                          type="button"
                          onClick={() => setCompBrowserOpen(false)}
                          className="p-1 text-gray-500 hover:text-gray-800 hover:bg-gray-200 rounded"
                          title="Close"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>
                    </div>

                    {/* Filter strip */}
                    <div
                      className="px-5 py-3 border-b border-gray-200 bg-white"
                      style={{ flexShrink: 0 }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, marginBottom: 8 }}>
                        <div>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Sale Date From</label>
                          <input
                            type="date"
                            value={stagedDateStart}
                            onChange={(e) => setStagedDateStart(e.target.value)}
                            className="px-2 py-1 text-sm border border-gray-300 rounded"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Sale Date To</label>
                          <input
                            type="date"
                            value={stagedDateEnd}
                            onChange={(e) => setStagedDateEnd(e.target.value)}
                            className="px-2 py-1 text-sm border border-gray-300 rounded"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setCompFilters(prev => ({ ...prev, salesDateStart: stagedDateStart, salesDateEnd: stagedDateEnd }));
                            setSalesPoolSearch(stagedSearch);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700"
                        >
                          Apply Dates
                        </button>

                        {/* Sales Codes (moved up so VCS/Type/Style/View row stays a clean 4-across) */}
                        <div style={{ minWidth: 180 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Sales Code</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {compFilters.salesCodes.map(code => (
                              <span
                                key={code}
                                className="text-xs px-2 py-0.5 rounded-full bg-blue-100 border border-blue-300 text-blue-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {code || '00'}
                                <button
                                  type="button"
                                  onClick={() => toggleCompFilterChip('salesCodes')(code)}
                                  className="hover:text-blue-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => {
                                if (e.target.value && !compFilters.salesCodes.includes(e.target.value)) {
                                  toggleCompFilterChip('salesCodes')(e.target.value);
                                }
                              }}
                              className="text-xs px-1 py-1 border border-gray-300 rounded"
                            >
                              <option value="">+ Code</option>
                              {uniqueSalesCodes.filter(c => !compFilters.salesCodes.includes(c)).map(code => (
                                <option key={code} value={code}>{code || '00'}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Radius (gated on subject geocoding) */}
                        <div title={!subjectGeocoded ? 'Subject is not geocoded — radius filter unavailable' : 'Filter sales by miles from subject'}>
                          <label
                            className="block text-[11px] font-medium mb-0.5"
                            style={{ color: subjectGeocoded ? '#4b5563' : '#9ca3af' }}
                          >
                            Within (miles){subjectGeocoded ? '' : ' — subject not geocoded'}
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.25"
                            value={compBrowserRadius}
                            onChange={(e) => setCompBrowserRadius(e.target.value)}
                            disabled={!subjectGeocoded}
                            placeholder="e.g. 1.5"
                            className="px-2 py-1 text-sm border border-gray-300 rounded"
                            style={{ width: 90, backgroundColor: subjectGeocoded ? '#fff' : '#f3f4f6' }}
                          />
                        </div>

                        <div className="flex-1 min-w-[180px]" style={{ flex: '1 1 180px', minWidth: 180 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Search Block / Lot / Address</label>
                          <input
                            type="text"
                            value={compBrowserSearch}
                            onChange={(e) => setCompBrowserSearch(e.target.value)}
                            placeholder="Quick search…"
                            className="w-full px-2 py-1 text-sm border border-gray-300 rounded"
                            style={{ width: '100%' }}
                          />
                        </div>
                      </div>
                      <div
                        className="text-xs"
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                          gap: 16,
                        }}
                      >
                        {/* VCS */}
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">VCS</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterVCS.map(v => (
                              <span
                                key={v}
                                className="px-2 py-0.5 rounded-full bg-green-100 border border-green-300 text-green-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {v}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterVCS(prev => prev.filter(x => x !== v))}
                                  className="hover:text-green-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterVCS(prev => [...prev, e.target.value]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ VCS</option>
                              {poolUniqueVCS.filter(v => !poolFilterVCS.includes(v)).map(v => (
                                <option key={v} value={v}>{v}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Type/Use */}
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Type/Use</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterType.map(t => (
                              <span
                                key={t}
                                className="px-2 py-0.5 rounded-full bg-blue-100 border border-blue-300 text-blue-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {getCodeLabel('typeUse', t) || t}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterType(prev => prev.filter(x => x !== t))}
                                  className="hover:text-blue-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterType(prev => [...prev, e.target.value]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ Type</option>
                              {poolUniqueTypes.filter(t => !poolFilterType.includes(t)).map(t => (
                                <option key={t} value={t}>{getCodeLabel('typeUse', t) || t}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Style */}
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Style</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterStyle.map(s => (
                              <span
                                key={s}
                                className="px-2 py-0.5 rounded-full bg-violet-100 border border-violet-300 text-violet-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {getCodeLabel('style', s) || s}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterStyle(prev => prev.filter(x => x !== s))}
                                  className="hover:text-violet-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterStyle(prev => [...prev, e.target.value]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ Style</option>
                              {poolUniqueStyles.filter(s => !poolFilterStyle.includes(s)).map(s => (
                                <option key={s} value={s}>{getCodeLabel('style', s) || s}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Model */}
                        {hasModels && (
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Model</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterModel.map(m => (
                              <span
                                key={m}
                                className="px-2 py-0.5 rounded-full bg-green-100 border border-green-300 text-green-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {m}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterModel(prev => prev.filter(x => x !== m))}
                                  className="hover:text-green-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterModel(prev => [...prev, e.target.value]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ Model</option>
                              {poolUniqueModels.filter(m => !poolFilterModel.includes(m)).map(m => (
                                <option key={m} value={m}>{m}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                        )}

                        {/* Misc */}
                        {hasMisc && (
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Misc</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterMisc.map(c => (
                              <span
                                key={c}
                                className="px-2 py-0.5 rounded-full bg-yellow-100 border border-yellow-300 text-yellow-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {miscLabel(c)}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterMisc(prev => prev.filter(x => x !== c))}
                                  className="hover:text-yellow-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterMisc(prev => [...prev, e.target.value]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ Misc</option>
                              {poolUniqueMisc.filter(c => !poolFilterMisc.includes(c)).map(c => (
                                <option key={c} value={c}>{miscLabel(c)}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                        )}

                        {/* Beds */}
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">Beds</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterBeds.map(b => (
                              <span
                                key={b}
                                className="px-2 py-0.5 rounded-full bg-indigo-100 border border-indigo-300 text-indigo-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {b}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterBeds(prev => prev.filter(x => x !== b))}
                                  className="hover:text-indigo-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterBeds(prev => [...prev, Number(e.target.value)]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ Beds</option>
                              {poolUniqueBeds.filter(b => !poolFilterBeds.includes(b)).map(b => (
                                <option key={b} value={b}>{b}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* View */}
                        <div style={{ minWidth: 0 }}>
                          <label className="block text-[11px] font-medium text-gray-600 mb-0.5">View</label>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                            {poolFilterView.map(v => (
                              <span
                                key={v}
                                className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-800"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                {getCodeLabel('view', v) || v}
                                <button
                                  type="button"
                                  onClick={() => setPoolFilterView(prev => prev.filter(x => x !== v))}
                                  className="hover:text-amber-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                            <select
                              value=""
                              onChange={(e) => { if (e.target.value) setPoolFilterView(prev => [...prev, e.target.value]); }}
                              className="px-1 py-0.5 border border-gray-300 rounded"
                            >
                              <option value="">+ View</option>
                              {poolUniqueViews.filter(v => !poolFilterView.includes(v)).map(v => (
                                <option key={v} value={v}>{getCodeLabel('view', v) || v}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Horizontal scrollbar mirrored above the header. The table's own
                        scrollbar is at the bottom of the scroll area, which sits below the
                        fold on a large town until you scroll all the way down. */}
                    <div
                      ref={compBrowserTopScrollRef}
                      onScroll={(e) => {
                        const target = compBrowserScrollRef.current;
                        if (target && target.scrollLeft !== e.currentTarget.scrollLeft) {
                          target.scrollLeft = e.currentTarget.scrollLeft;
                        }
                      }}
                      style={{ flexShrink: 0, overflowX: 'auto', overflowY: 'hidden', borderBottom: '1px solid #e5e7eb' }}
                    >
                      <div style={{ width: compBrowserScrollWidth || '100%', height: 1 }} />
                    </div>

                    {/* Table */}
                    <div
                      ref={compBrowserScrollRef}
                      onScroll={(e) => {
                        const target = compBrowserTopScrollRef.current;
                        if (target && target.scrollLeft !== e.currentTarget.scrollLeft) {
                          target.scrollLeft = e.currentTarget.scrollLeft;
                        }
                      }}
                      style={{ flex: '1 1 auto', overflow: 'auto', minHeight: 0 }}
                    >
                      <table ref={compBrowserTableRef} className="min-w-full text-xs" style={{ width: 'max-content', minWidth: '100%' }}>
                        <thead className="bg-gray-50 sticky top-0 z-10">
                          <tr>
                            <th className="px-2 py-2 text-center font-medium text-gray-600 w-10">Pick</th>
                            {[
                              { key: 'vcs', label: 'VCS', align: 'left' },
                              { key: 'block', label: 'Block', align: 'left' },
                              { key: 'lot', label: 'Lot', align: 'left' },
                              { key: 'qual', label: 'Qual', align: 'left' },
                              { key: 'class', label: 'Class', align: 'left' },
                              { key: 'location', label: 'Location', align: 'left' },
                              { key: 'sales_date', label: 'Sale Date', align: 'left' },
                              { key: 'sales_price', label: 'Sale Price', align: 'right' },
                              { key: 'nu', label: 'NU', align: 'center' },
                              { key: 'type_use', label: 'Type/Use', align: 'left' },
                              { key: 'style', label: 'Style', align: 'left' },
                              ...(hasModels ? [{ key: 'model', label: 'Model', align: 'left' }] : []),
                              ...(hasMisc ? [{ key: 'misc', label: 'Misc', align: 'left' }] : []),
                              { key: 'year_built', label: 'Yr Built', align: 'right' },
                              { key: 'sfla', label: 'Size', align: 'right' },
                              { key: 'ppsf', label: 'PPSF', align: 'right' },
                              { key: 'beds', label: 'Beds', align: 'right' },
                              { key: 'baths', label: 'Baths', align: 'right' },
                              { key: 'int_cond', label: 'Int. Cond.', align: 'left' },
                            ].map(col => (
                              <th
                                key={col.key}
                                className={`px-2 py-2 font-medium text-gray-600 text-${col.align}`}
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleSort(col.key)}
                                  className="font-medium text-gray-600 hover:text-gray-900"
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    cursor: 'pointer',
                                    textAlign: col.align,
                                    width: '100%',
                                    color: compBrowserSort.key === col.key ? '#1d4ed8' : undefined,
                                  }}
                                  title={`Sort by ${col.label}`}
                                >
                                  {col.label}{sortIndicator(col.key)}
                                </button>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {rows.length === 0 && (
                            <tr>
                              <td colSpan={18 + (hasModels ? 1 : 0) + (hasMisc ? 1 : 0)} className="px-4 py-8 text-center text-gray-500">
                                No sales match the current filters. Try Reset Filters or toggle "Show all sales".
                              </td>
                            </tr>
                          )}
                          {rows.map((p, idx) => {
                            const key = p._poolKey;
                            const alreadyLoaded = loadedKeys.has(propKey(p));
                            const isSelected = selectedSet.has(key);
                            const adjSfla = Number(getAdjustedSFLA(p)) || 0;
                            const ppsf = p.sales_price && adjSfla > 0 ? p.sales_price / adjSfla : 0;
                            const rowBg = alreadyLoaded
                              ? 'bg-gray-100 text-gray-400'
                              : (p._included ? 'bg-green-50' : '');
                            const bedBath = bedBathFor(p);
                            const intCondCode = p.asset_int_cond || '';
                            const intCondName = intCondCode && codeDefinitions
                              ? (interpretCodes.getInteriorConditionName(p, codeDefinitions, vendorType) || '')
                              : '';
                            const intCondDisplay = intCondCode
                              ? (intCondName ? `${intCondCode} (${intCondName})` : intCondCode)
                              : '';
                            return (
                              <tr
                                key={key + '-' + idx}
                                className={`${rowBg} ${alreadyLoaded ? '' : 'hover:bg-blue-50'} transition-colors`}
                              >
                                <td className="px-2 py-1.5 text-center">
                                  {alreadyLoaded ? (
                                    <span title="Already loaded in comp grid" className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-gray-300 text-white">
                                      <CheckCircle className="w-4 h-4" />
                                    </span>
                                  ) : (
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      disabled={!isSelected && remainingCapacity === 0}
                                      onChange={() => toggleSelect(key, alreadyLoaded)}
                                      className="rounded cursor-pointer"
                                      title={!isSelected && remainingCapacity === 0 ? 'Slot cap reached — uncheck a row or clear comps' : ''}
                                    />
                                  )}
                                </td>
                                <td className="px-2 py-1.5 whitespace-nowrap">
                                  {p.property_vcs || ''}
                                  {p._isFarm && <span className="ml-1 px-1 py-0.5 text-[10px] font-medium bg-amber-100 text-amber-800 rounded">FARM</span>}
                                  {p._isPackage && !p._isFarm && <span className="ml-1 px-1 py-0.5 text-[10px] font-medium bg-violet-100 text-violet-800 rounded">PKG</span>}
                                </td>
                                <td className="px-2 py-1.5">{p.property_block}</td>
                                <td className="px-2 py-1.5">{p.property_lot}</td>
                                <td className="px-2 py-1.5">{p.property_qualifier || ''}</td>
                                <td className="px-2 py-1.5">{p.property_m4_class || ''}</td>
                                <td className="px-2 py-1.5 truncate" style={{ maxWidth: 180 }} title={p.property_location || ''}>{p.property_location || ''}</td>
                                <td className="px-2 py-1.5">{p.sales_date || ''}</td>
                                <td className="px-2 py-1.5 text-right font-mono">{p.sales_price ? `$${Number(p.sales_price).toLocaleString()}` : '-'}</td>
                                <td className="px-2 py-1.5 text-center">{displaySalesNu(p, '00')}</td>
                                <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_type_use ? getCodeLabel('typeUse', p.asset_type_use) : ''}</td>
                                <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_design_style ? getCodeLabel('style', p.asset_design_style) : ''}</td>
                                {hasModels && <td className="px-2 py-1.5 whitespace-nowrap">{p.asset_model || ''}</td>}
                                {hasMisc && <td className="px-2 py-1.5 whitespace-nowrap" title={getMiscCodes(p, vendorType).map(miscLabel).join('\n')}>{getMiscCodes(p, vendorType).join(', ')}</td>}
                                <td className="px-2 py-1.5 text-right">{p.asset_year_built || ''}</td>
                                <td className="px-2 py-1.5 text-right">{adjSfla > 0 ? Number(adjSfla).toLocaleString() : '-'}</td>
                                <td className="px-2 py-1.5 text-right font-mono">{ppsf > 0 ? `${ppsf.toFixed(0)}` : '-'}</td>
                                <td className="px-2 py-1.5 text-right">{bedBath.beds > 0 ? bedBath.beds : '-'}</td>
                                <td className="px-2 py-1.5 text-right">{bedBath.baths > 0 ? formatBaths(bedBath.baths) : '-'}</td>
                                <td className="px-2 py-1.5 whitespace-nowrap" title={intCondName || ''}>{intCondDisplay || '-'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Footer */}
                    <div
                      className="px-5 py-3 border-t border-gray-200 bg-gray-50"
                      style={{
                        flexShrink: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        borderBottomLeftRadius: 8,
                        borderBottomRightRadius: 8,
                      }}
                    >
                      <div className="text-xs text-gray-600">
                        Showing {rows.length} sale{rows.length === 1 ? '' : 's'} · {compBrowserShowAll ? 'all sales' : 'included only'}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <button
                          type="button"
                          onClick={handleClearAllComps}
                          className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded hover:bg-red-50"
                          title="Empty all 5 comp slots so you can pick a fresh set (subject is preserved)"
                        >
                          Clear All Comps
                        </button>
                        <button
                          type="button"
                          onClick={() => setCompBrowserOpen(false)}
                          className="px-3 py-1.5 text-xs font-medium text-gray-700 bg-white border border-gray-300 rounded hover:bg-gray-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleAddSelected}
                          disabled={compBrowserSelected.length === 0}
                          className={`px-3 py-1.5 text-xs font-medium rounded ${
                            compBrowserSelected.length === 0
                              ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                              : 'bg-blue-600 text-white hover:bg-blue-700'
                          }`}
                        >
                          Add Selected ({compBrowserSelected.length})
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

          </div>
        )}

        {/* SUMMARY TAB */}
        {activeSubTab === 'summary' && (
          <div className="space-y-6">
            {(() => {
              // Summary uses saved result sets (named snapshots) as the source of truth.
              // This acts as a working total — users save batches and the Summary aggregates
              // across all saved sets. If a property appears in multiple sets, the latest wins.
              const savedResults = [];
              const seenKeys = new Map(); // composite_key -> index in savedResults

              // Process result sets from oldest to newest (they're ordered desc by created_at, so reverse)
              const orderedSets = [...(savedResultSets || [])].reverse();
              orderedSets.forEach(rs => {
                if (!rs.results || !Array.isArray(rs.results)) return;
                rs.results.forEach(r => {
                  const key = r.subject?.property_composite_key;
                  if (!key || !r.projectedAssessment) return;
                  // Look up current property data (may have been refreshed since save)
                  const currentProp = properties.find(p => p.property_composite_key === key);
                  const entry = {
                    subject: currentProp || r.subject,
                    comparables: r.comparables || [],
                    projectedAssessment: r.projectedAssessment,
                    confidenceScore: r.confidenceScore || 0,
                  };
                  if (seenKeys.has(key)) {
                    // Replace with newer result (later result set wins)
                    savedResults[seenKeys.get(key)] = entry;
                  } else {
                    seenKeys.set(key, savedResults.length);
                    savedResults.push(entry);
                  }
                });
              });

              const successful = savedResults;

              // "Not done" = all residential properties that are NOT in any saved result set
              const savedKeys = new Set(seenKeys.keys());
              const notDone = properties.filter(p => {
                if (savedKeys.has(p.property_composite_key)) return false;
                // Only count residential+ (building class > 10, i.e. not vacant/exempt)
                const bc = parseInt(p.asset_building_class) || 0;
                if (bc <= 10) return false;
                // Only main cards
                const card = (p.property_addl_card || '').toString().trim();
                const isMain = vendorType === 'BRT'
                  ? (!card || card === '1' || card === '')
                  : (!card || card.toUpperCase() === 'M' || card.toUpperCase() === 'MAIN' || card === '');
                return isMain;
              });

              // VCS breakdown: saved (done) vs not done
              const vcsSummary = {};
              successful.forEach(r => {
                const vcs = r.subject?.property_vcs || 'Unknown';
                if (!vcsSummary[vcs]) vcsSummary[vcs] = { count: 0, missingCount: 0 };
                vcsSummary[vcs].count++;
              });
              notDone.forEach(p => {
                const vcs = p.property_vcs || 'Unknown';
                if (!vcsSummary[vcs]) vcsSummary[vcs] = { count: 0, missingCount: 0 };
                vcsSummary[vcs].missingCount++;
              });

              // Sort the notDone list
              const sortedNotDone = [...notDone].sort((a, b) => {
                const field = summarySort.field;
                let aVal = a[field] ?? '';
                let bVal = b[field] ?? '';
                // Numeric sort for assessment
                if (field === '_currentAsmt') {
                  aVal = (a.values_mod_total || a.values_cama_total || 0);
                  bVal = (b.values_mod_total || b.values_cama_total || 0);
                  return summarySort.dir === 'asc' ? aVal - bVal : bVal - aVal;
                }
                // String sort
                aVal = String(aVal).toLowerCase();
                bVal = String(bVal).toLowerCase();
                if (aVal < bVal) return summarySort.dir === 'asc' ? -1 : 1;
                if (aVal > bVal) return summarySort.dir === 'asc' ? 1 : -1;
                return 0;
              });

              const handleSortClick = (field) => {
                setSummarySort(prev => ({
                  field,
                  dir: prev.field === field && prev.dir === 'asc' ? 'desc' : 'asc'
                }));
              };

              const sortArrow = (field) => {
                if (summarySort.field !== field) return '';
                return summarySort.dir === 'asc' ? ' ▲' : ' ▼';
              };

              // Class summary with rounding to nearest $100
              const classSummary = {
                '1': { count: 0, currentTotal: 0, newTotal: 0, description: 'Vacant Land' },
                '2': { count: 0, currentTotal: 0, newTotal: 0, description: 'Residential' },
                '3A': { count: 0, currentTotal: 0, newTotal: 0, description: 'Farmhouse' },
                '3B': { count: 0, currentTotal: 0, newTotal: 0, description: 'Qualified Farmland' },
                '4A': { count: 0, currentTotal: 0, newTotal: 0, description: 'Commercial' },
                '4B': { count: 0, currentTotal: 0, newTotal: 0, description: 'Industrial' },
                '4C': { count: 0, currentTotal: 0, newTotal: 0, description: 'Apartment' },
                '6A': { count: 0, currentTotal: 0, newTotal: 0, description: 'Personal Property' },
                '6B': { count: 0, currentTotal: 0, newTotal: 0, description: 'Machinery, Apparatus' }
              };

              // Classes NOT evaluated by CME — use CAMA values directly
              const nonCmeClasses = new Set(['1', '3B', '4A', '4B', '4C', '6A', '6B']);

              // Populate non-CME classes and Class 2/3A detached-only (building class ≤ 10)
              // Use property_cama_class for non-CME eligible properties
              properties.forEach(p => {
                const camaClass = p.property_cama_class || '';
                if (!classSummary[camaClass]) return;
                // Only main cards
                const card = (p.property_addl_card || '').toString().trim();
                const isMain = vendorType === 'BRT'
                  ? (!card || card === '1' || card === '')
                  : (!card || card.toUpperCase() === 'M' || card.toUpperCase() === 'MAIN' || card === '');
                if (!isMain) return;
                // Exclude exempt
                if (p.property_facility === 'EXEMPT') return;

                const bc = parseInt(p.asset_building_class) || 0;

                if (nonCmeClasses.has(camaClass)) {
                  // Non-CME class: always use CAMA value, classified by CAMA class
                  const camaTotal = p.values_cama_total || 0;
                  classSummary[camaClass].count++;
                  classSummary[camaClass].currentTotal += camaTotal;
                  classSummary[camaClass].newTotal += camaTotal;
                } else if ((camaClass === '2' || camaClass === '3A') && bc <= 10) {
                  // Residential/Farmhouse with no home (detached garage, pool only)
                  // CME doesn't evaluate these — use CAMA value
                  if (savedKeys.has(p.property_composite_key)) return; // skip if already in saved results
                  const camaTotal = p.values_cama_total || 0;
                  classSummary[camaClass].count++;
                  classSummary[camaClass].currentTotal += camaTotal;
                  classSummary[camaClass].newTotal += camaTotal;
                }
              });

              // Add CME set-aside results (Class 2 / 3A with building class > 10)
              successful.forEach(r => {
                const m4Class = r.subject?.property_m4_class || '';
                const currentTotal = r.subject?.values_mod_total || r.subject?.values_cama_total || 0;
                const roundedNew = Math.round((r.projectedAssessment || 0) / 100) * 100;

                if (classSummary[m4Class]) {
                  classSummary[m4Class].count++;
                  classSummary[m4Class].currentTotal += currentTotal;
                  classSummary[m4Class].newTotal += roundedNew;
                }
              });

              // Aggregates
              const class4Count = classSummary['4A'].count + classSummary['4B'].count + classSummary['4C'].count;
              const class4Current = classSummary['4A'].currentTotal + classSummary['4B'].currentTotal + classSummary['4C'].currentTotal;
              const class4New = classSummary['4A'].newTotal + classSummary['4B'].newTotal + classSummary['4C'].newTotal;

              const class6Count = classSummary['6A'].count + classSummary['6B'].count;
              const class6Current = classSummary['6A'].currentTotal + classSummary['6B'].currentTotal;
              const class6New = classSummary['6A'].newTotal + classSummary['6B'].newTotal;

              const grandCount = Object.values(classSummary).reduce((s, c) => s + c.count, 0);
              const grandCurrent = Object.values(classSummary).reduce((s, c) => s + c.currentTotal, 0);
              const grandNew = Object.values(classSummary).reduce((s, c) => s + c.newTotal, 0);

              const pctChange = (curr, nw) => curr > 0 ? ((nw - curr) / curr * 100) : 0;

              // Export Excel Update handler
              const handleSummaryExportUpdate = () => {
                if (successful.length === 0) return;

                const rows = successful.map(r => {
                  const subject = r.subject;
                  const roundedNew = Math.round((r.projectedAssessment || 0) / 100) * 100;
                  const currentLand = subject.values_cama_land || 0;
                  const improvementOverride = roundedNew - currentLand;
                  const card = subject.property_addl_card || (vendorType === 'BRT' ? '1' : 'M');

                  return {
                    'Block': subject.property_block || '',
                    'Lot': subject.property_lot || '',
                    'Qualifier': subject.property_qualifier || '',
                    'Card': card,
                    'Improvement Override': improvementOverride > 0 ? improvementOverride : 0
                  };
                });

                const worksheet = XLSX.utils.json_to_sheet(rows);
                const range = XLSX.utils.decode_range(worksheet['!ref']);

                // Format block/lot as text
                for (let R = 1; R <= range.e.r; R++) {
                  const blockCell = worksheet[XLSX.utils.encode_cell({ r: R, c: 0 })];
                  const lotCell = worksheet[XLSX.utils.encode_cell({ r: R, c: 1 })];
                  if (blockCell) { blockCell.t = 's'; blockCell.v = String(blockCell.v); }
                  if (lotCell) { lotCell.t = 's'; lotCell.v = String(lotCell.v); }
                }

                // Currency format for improvement override
                for (let R = 1; R <= range.e.r; R++) {
                  const cell = worksheet[XLSX.utils.encode_cell({ r: R, c: 4 })];
                  if (cell) cell.z = '$#,##0';
                }

                worksheet['!cols'] = [
                  { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 8 }, { wch: 22 }
                ];

                const workbook = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(workbook, worksheet, 'CME Update');
                XLSX.writeFile(workbook, `CME_Update_${jobData.job_name}_${new Date().toISOString().split('T')[0]}.xlsx`);
              };

              return (
                <>
                  {/* Info Section */}
                  <div className="bg-gradient-to-r from-slate-50 to-gray-50 border border-gray-200 rounded-lg p-6">
                    <h3 className="text-lg font-bold text-gray-900 mb-4">CME Evaluation Overview</h3>

                    {/* Top Stats Cards */}
                    <div className="grid grid-cols-3 gap-4 mb-6">
                      <div className="bg-white rounded-lg border border-green-300 p-4 text-center">
                        <div className="text-3xl font-bold text-green-600">{successful.length}</div>
                        <div className="text-xs text-gray-500 mt-1">Saved (Done)</div>
                      </div>
                      <div className="bg-white rounded-lg border border-amber-300 p-4 text-center">
                        <div className="text-3xl font-bold text-amber-600">{notDone.length}</div>
                        <div className="text-xs text-gray-500 mt-1">Not Yet Evaluated</div>
                      </div>
                      <div className="bg-white rounded-lg border border-blue-300 p-4 text-center">
                        <div className="text-3xl font-bold text-blue-600">{successful.length + notDone.length}</div>
                        <div className="text-xs text-gray-500 mt-1">Total Residential</div>
                      </div>
                    </div>

                    {/* VCS Breakdown */}
                    <div className="bg-white rounded-lg border border-gray-300 overflow-hidden">
                      <div className="px-4 py-3 bg-gray-100 border-b border-gray-300">
                        <h4 className="font-semibold text-gray-700 text-sm">By VCS</h4>
                      </div>
                      <div className="max-h-48 overflow-y-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-gray-50 sticky top-0">
                            <tr>
                              <th className="px-3 py-2 text-left font-semibold text-gray-600">VCS</th>
                              <th className="px-3 py-2 text-right font-semibold text-green-700">Saved</th>
                              <th className="px-3 py-2 text-right font-semibold text-amber-700">Not Done</th>
                              <th className="px-3 py-2 text-right font-semibold text-gray-700">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {Object.entries(vcsSummary).sort((a, b) => a[0].localeCompare(b[0])).map(([vcs, data]) => (
                              <tr key={vcs} className="hover:bg-gray-50">
                                <td className="px-3 py-1.5 font-medium text-gray-900">{vcs}</td>
                                <td className="px-3 py-1.5 text-right text-green-700 font-semibold">{data.count}</td>
                                <td className="px-3 py-1.5 text-right text-amber-600 font-semibold">{data.missingCount > 0 ? data.missingCount : '-'}</td>
                                <td className="px-3 py-1.5 text-right text-gray-700 font-semibold">{data.count + data.missingCount}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Not Done Detail */}
                    {notDone.length > 0 && (
                      <div className="mt-4 bg-amber-50 border border-amber-300 rounded-lg p-4">
                        <h4 className="text-sm font-semibold text-amber-800 mb-2">
                          Properties Not Yet Evaluated ({notDone.length})
                        </h4>
                        <div className="max-h-64 overflow-y-auto">
                          <table className="min-w-full text-xs">
                            <thead className="sticky top-0">
                              <tr className="bg-amber-100">
                                <th className="px-2 py-1 text-left cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('property_vcs')}>VCS{sortArrow('property_vcs')}</th>
                                <th className="px-2 py-1 text-left cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('property_block')}>Block{sortArrow('property_block')}</th>
                                <th className="px-2 py-1 text-left cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('property_lot')}>Lot{sortArrow('property_lot')}</th>
                                <th className="px-2 py-1 text-left cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('property_qualifier')}>Qual{sortArrow('property_qualifier')}</th>
                                <th className="px-2 py-1 text-left cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('property_location')}>Location{sortArrow('property_location')}</th>
                                <th className="px-2 py-1 text-left cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('asset_type_use')}>Type/Use{sortArrow('asset_type_use')}</th>
                                <th className="px-2 py-1 text-right cursor-pointer select-none hover:bg-amber-200" onClick={() => handleSortClick('_currentAsmt')}>Current Asmt{sortArrow('_currentAsmt')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {sortedNotDone.map((p, idx) => (
                                <tr key={idx} className="border-t border-amber-200">
                                  <td className="px-2 py-1">{p.property_vcs}</td>
                                  <td className="px-2 py-1">{p.property_block}</td>
                                  <td className="px-2 py-1">{p.property_lot}</td>
                                  <td className="px-2 py-1">{p.property_qualifier || ''}</td>
                                  <td className="px-2 py-1 max-w-xs truncate">{p.property_location}</td>
                                  <td className="px-2 py-1">{p.asset_type_use || ''}</td>
                                  <td className="px-2 py-1 text-right">${(p.values_mod_total || p.values_cama_total || 0).toLocaleString()}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Projected CME Valuation */}
                  <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-lg p-6">
                    <h3 className="text-lg font-bold text-gray-900 mb-4">Projected Net Valuation (Taxable) - CME Total</h3>
                    <p className="text-xs text-gray-500 mb-4">Based on saved result sets. Values rounded to nearest $100.</p>

                    <div className="bg-white rounded-lg border border-gray-300 overflow-hidden">
                      <table className="w-full">
                        <thead className="bg-gray-100 border-b border-gray-300">
                          <tr>
                            <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Class</th>
                            <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Description</th>
                            <th className="px-3 py-3 text-right text-sm font-semibold text-gray-700">Count</th>
                            <th className="px-4 py-3 text-right text-sm font-semibold text-gray-700">Current Valuation</th>
                            <th className="px-4 py-3 text-right text-sm font-semibold text-gray-700">CME Projected</th>
                            <th className="px-4 py-3 text-right text-sm font-semibold text-gray-700">Change</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                          {['1', '2', '3A', '3B'].map(cls => {
                            const data = classSummary[cls];
                            const change = pctChange(data.currentTotal, data.newTotal);
                            return (
                              <tr key={cls} className="hover:bg-gray-50">
                                <td className="px-4 py-3 text-sm font-medium text-gray-900">Class {cls}</td>
                                <td className="px-4 py-3 text-sm text-gray-700">{data.description}</td>
                                <td className="px-3 py-3 text-sm text-right font-semibold text-gray-900">{data.count > 0 ? data.count.toLocaleString() : '-'}</td>
                                <td className="px-4 py-3 text-sm text-right font-semibold text-gray-700">{data.count > 0 ? `$${data.currentTotal.toLocaleString()}` : '-'}</td>
                                <td className="px-4 py-3 text-base text-right font-bold text-blue-600">{data.count > 0 ? `$${data.newTotal.toLocaleString()}` : '-'}</td>
                                <td className={`px-4 py-3 text-sm text-right font-semibold ${change > 0 ? 'text-green-700' : change < 0 ? 'text-red-700' : 'text-gray-500'}`}>
                                  {data.count > 0 ? `${change > 0 ? '+' : ''}${change.toFixed(2)}%` : '-'}
                                </td>
                              </tr>
                            );
                          })}
                          {['4A', '4B', '4C'].map(cls => {
                            const data = classSummary[cls];
                            const change = pctChange(data.currentTotal, data.newTotal);
                            return (
                              <tr key={cls} className="hover:bg-gray-50">
                                <td className="px-4 py-3 text-sm font-medium text-gray-900">Class {cls}</td>
                                <td className="px-4 py-3 text-sm text-gray-700">{data.description}</td>
                                <td className="px-3 py-3 text-sm text-right font-semibold text-gray-900">{data.count > 0 ? data.count.toLocaleString() : '-'}</td>
                                <td className="px-4 py-3 text-sm text-right font-semibold text-gray-700">{data.count > 0 ? `$${data.currentTotal.toLocaleString()}` : '-'}</td>
                                <td className="px-4 py-3 text-base text-right font-bold text-blue-600">{data.count > 0 ? `$${data.newTotal.toLocaleString()}` : '-'}</td>
                                <td className={`px-4 py-3 text-sm text-right font-semibold ${change > 0 ? 'text-green-700' : change < 0 ? 'text-red-700' : 'text-gray-500'}`}>
                                  {data.count > 0 ? `${change > 0 ? '+' : ''}${change.toFixed(2)}%` : '-'}
                                </td>
                              </tr>
                            );
                          })}
                          <tr className="bg-orange-50 hover:bg-orange-100 border-t-2 border-orange-300">
                            <td className="px-4 py-3 text-sm font-bold text-orange-700">Class 4*</td>
                            <td className="px-4 py-3 text-sm font-semibold text-orange-700">Aggregate Total</td>
                            <td className="px-3 py-3 text-sm text-right font-bold text-orange-700">{class4Count > 0 ? class4Count.toLocaleString() : '-'}</td>
                            <td className="px-4 py-3 text-sm text-right font-bold text-orange-700">{class4Count > 0 ? `$${class4Current.toLocaleString()}` : '-'}</td>
                            <td className="px-4 py-3 text-base text-right font-bold text-orange-700">{class4Count > 0 ? `$${class4New.toLocaleString()}` : '-'}</td>
                            <td className={`px-4 py-3 text-sm text-right font-bold ${pctChange(class4Current, class4New) > 0 ? 'text-green-700' : pctChange(class4Current, class4New) < 0 ? 'text-red-700' : 'text-orange-700'}`}>
                              {class4Count > 0 ? `${pctChange(class4Current, class4New) > 0 ? '+' : ''}${pctChange(class4Current, class4New).toFixed(2)}%` : '-'}
                            </td>
                          </tr>
                          {['6A', '6B'].map(cls => {
                            const data = classSummary[cls];
                            const change = pctChange(data.currentTotal, data.newTotal);
                            return (
                              <tr key={cls} className="hover:bg-gray-50">
                                <td className="px-4 py-3 text-sm font-medium text-gray-900">Class {cls}</td>
                                <td className="px-4 py-3 text-sm text-gray-700">{data.description}</td>
                                <td className="px-3 py-3 text-sm text-right font-semibold text-gray-900">{data.count > 0 ? data.count.toLocaleString() : '-'}</td>
                                <td className="px-4 py-3 text-sm text-right font-semibold text-gray-700">{data.count > 0 ? `$${data.currentTotal.toLocaleString()}` : '-'}</td>
                                <td className="px-4 py-3 text-base text-right font-bold text-blue-600">{data.count > 0 ? `$${data.newTotal.toLocaleString()}` : '-'}</td>
                                <td className={`px-4 py-3 text-sm text-right font-semibold ${change > 0 ? 'text-green-700' : change < 0 ? 'text-red-700' : 'text-gray-500'}`}>
                                  {data.count > 0 ? `${change > 0 ? '+' : ''}${change.toFixed(2)}%` : '-'}
                                </td>
                              </tr>
                            );
                          })}
                          <tr className="bg-purple-50 hover:bg-purple-100 border-t-2 border-purple-300">
                            <td className="px-4 py-3 text-sm font-bold text-purple-700">Class 6*</td>
                            <td className="px-4 py-3 text-sm font-semibold text-purple-700">Aggregate Total</td>
                            <td className="px-3 py-3 text-sm text-right font-bold text-purple-700">{class6Count > 0 ? class6Count.toLocaleString() : '-'}</td>
                            <td className="px-4 py-3 text-sm text-right font-bold text-purple-700">{class6Count > 0 ? `$${class6Current.toLocaleString()}` : '-'}</td>
                            <td className="px-4 py-3 text-base text-right font-bold text-purple-700">{class6Count > 0 ? `$${class6New.toLocaleString()}` : '-'}</td>
                            <td className={`px-4 py-3 text-sm text-right font-bold ${pctChange(class6Current, class6New) > 0 ? 'text-green-700' : pctChange(class6Current, class6New) < 0 ? 'text-red-700' : 'text-purple-700'}`}>
                              {class6Count > 0 ? `${pctChange(class6Current, class6New) > 0 ? '+' : ''}${pctChange(class6Current, class6New).toFixed(2)}%` : '-'}
                            </td>
                          </tr>
                          <tr className="bg-blue-600 text-white border-t-4 border-blue-700">
                            <td className="px-4 py-4 text-sm font-bold" colSpan="2"></td>
                            <td className="px-3 py-4 text-right">
                              <div className="text-xs font-semibold mb-1">Total Lines</div>
                              <div className="text-base font-bold">{grandCount.toLocaleString()}</div>
                            </td>
                            <td className="px-4 py-4 text-right">
                              <div className="text-xs font-semibold mb-1">Current Valuation</div>
                              <div className="text-base font-bold">${grandCurrent.toLocaleString()}</div>
                            </td>
                            <td className="px-4 py-4 text-right">
                              <div className="text-xs font-semibold mb-1">CME Projected Total</div>
                              <div className="text-xl font-bold">${grandNew.toLocaleString()}</div>
                            </td>
                            <td className="px-4 py-4 text-right">
                              <div className="text-xs font-semibold mb-1">Net Change</div>
                              <div className={`text-base font-bold ${pctChange(grandCurrent, grandNew) > 0 ? 'text-green-200' : 'text-red-200'}`}>
                                {grandCount > 0 ? `${pctChange(grandCurrent, grandNew) > 0 ? '+' : ''}${pctChange(grandCurrent, grandNew).toFixed(2)}%` : '-'}
                              </div>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Export Buttons */}
                  <div className="bg-white border border-gray-300 rounded-lg p-6">
                    <h3 className="text-lg font-bold text-gray-900 mb-4">Export</h3>
                    <div className="flex gap-4">
                      <button
                        onClick={handleSummaryExportUpdate}
                        disabled={successful.length === 0}
                        className="px-5 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium flex items-center gap-2"
                      >
                        <Download className="w-4 h-4" />
                        Export Excel Update
                      </button>
                      <button
                        disabled
                        className="px-5 py-3 bg-gray-400 text-white rounded-lg cursor-not-allowed text-sm font-medium flex items-center gap-2 opacity-60"
                        title="Coming soon"
                      >
                        <FileText className="w-4 h-4" />
                        Build Final Roster
                      </button>
                    </div>
                    <p className="mt-3 text-xs text-gray-500">
                      <strong>Export Excel Update:</strong> Block, Lot, Qualifier, Card, Improvement Override (CME value minus current land).
                    </p>
                    <p className="text-xs text-gray-400">
                      <strong>Build Final Roster:</strong> Placeholder — column selection and build process will be configured separately.
                    </p>
                  </div>

                  {successful.length === 0 && (
                    <div className="text-center py-16 text-gray-400">
                      <BarChart3 className="w-16 h-16 mx-auto mb-4 opacity-30" />
                      <p className="text-lg font-medium">No evaluation results yet</p>
                      <p className="text-sm mt-2">Run an evaluation from the Search & Results tab, or load a saved result set.</p>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* MANAGE RESULT SETS TAB */}
        {activeSubTab === 'manage-result-sets' && (
          <ManageResultSetsTab jobData={jobData} />
        )}

        {/* VACANT LAND APPRAISAL TAB */}
        {activeSubTab === 'vacant-land' && (
          <VacantLandAppraisalTab
            properties={properties}
            jobData={jobData}
            vendorType={vendorType}
            codeDefinitions={codeDefinitions}
            marketLandData={marketLandData}
            onUpdateJobCache={onUpdateJobCache}
            vacantLandSubject={vacantLandSubject}
            setVacantLandSubject={setVacantLandSubject}
            vacantLandComps={vacantLandComps}
            setVacantLandComps={setVacantLandComps}
            vacantLandEvaluating={vacantLandEvaluating}
            setVacantLandEvaluating={setVacantLandEvaluating}
            vacantLandResult={vacantLandResult}
            setVacantLandResult={setVacantLandResult}
          />
        )}

        {/* OLD PLACEHOLDER - TO BE REMOVED */}
        {false && (
          <div className="space-y-4">
            <div className="bg-white border border-gray-300 rounded-lg overflow-hidden">
              {/* Header with title and buttons */}
              <div className="bg-blue-600 px-4 py-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-white">Vacant Land Appraisal Grid</h4>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => {
                        // Save functionality placeholder
                        alert('Saved vacant land appraisal');
                      }}
                      className="px-3 py-1.5 bg-white text-blue-600 rounded text-sm font-medium hover:bg-blue-50"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => {
                        // PDF export placeholder
                        alert('PDF export coming soon');
                      }}
                      className="flex items-center gap-2 px-3 py-1.5 bg-white text-blue-600 rounded text-sm font-medium hover:bg-blue-50"
                    >
                      Export PDF
                    </button>
                  </div>
                </div>
              </div>

              {/* Input section for subject and comparables */}
              <div className="p-4 bg-gray-50 border-b border-gray-200">
                <div className="mb-4">
                  <h5 className="text-sm font-semibold text-gray-700 mb-3">Subject Property</h5>
                  <div className="grid grid-cols-3 gap-3">
                    <input
                      type="text"
                      placeholder="Block"
                      value={vacantLandSubject.block}
                      onChange={(e) => setVacantLandSubject({...vacantLandSubject, block: e.target.value})}
                      className="px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="text"
                      placeholder="Lot"
                      value={vacantLandSubject.lot}
                      onChange={(e) => setVacantLandSubject({...vacantLandSubject, lot: e.target.value})}
                      className="px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <input
                      type="text"
                      placeholder="Qualifier (optional)"
                      value={vacantLandSubject.qualifier}
                      onChange={(e) => setVacantLandSubject({...vacantLandSubject, qualifier: e.target.value})}
                      className="px-3 py-2 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <h5 className="text-sm font-semibold text-gray-700 mb-3">Comparable Sales (enter block/lot)</h5>
                  <div className="grid grid-cols-6 gap-2">
                    {vacantLandComps.map((comp, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          type="text"
                          placeholder="Block"
                          value={comp.block}
                          onChange={(e) => {
                            const updated = [...vacantLandComps];
                            updated[idx].block = e.target.value;
                            setVacantLandComps(updated);
                          }}
                          className="flex-1 px-2 py-1.5 border border-gray-300 rounded text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <input
                          type="text"
                          placeholder="Lot"
                          value={comp.lot}
                          onChange={(e) => {
                            const updated = [...vacantLandComps];
                            updated[idx].lot = e.target.value;
                            setVacantLandComps(updated);
                          }}
                          className="flex-1 px-2 py-1.5 border border-gray-300 rounded text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Grid Table */}
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-gray-100 border-b-2 border-gray-300">
                      <th className="sticky left-0 z-10 bg-gray-100 px-3 py-3 text-left font-semibold text-gray-700 border-r-2 border-gray-300 w-32">
                        Attribute
                      </th>
                      <th className="px-3 py-3 text-center font-semibold bg-slate-100 border-l border-gray-300 w-24">
                        Subject
                      </th>
                      {[1, 2, 3].map((compNum) => (
                        <th key={compNum} className="px-3 py-3 text-center font-semibold bg-blue-50 border-l border-gray-300 w-24">
                          Comp {compNum}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="bg-white">
                    {/* Block */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Block</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">{vacantLandSubject.block || '-'}</td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">{comp.block || '-'}</td>
                      ))}
                    </tr>

                    {/* Lot */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Lot</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">{vacantLandSubject.lot || '-'}</td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">{comp.lot || '-'}</td>
                      ))}
                    </tr>

                    {/* Location */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Location</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">
                        {(() => {
                          if (vacantLandSubject.block && vacantLandSubject.lot) {
                            const composite = vacantLandSubject.block + '-' + vacantLandSubject.lot + (vacantLandSubject.qualifier || '');
                            const prop = properties.find(p => p.property_composite_key === composite);
                            return prop?.property_location || '-';
                          }
                          return '-';
                        })()}
                      </td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">
                          {(() => {
                            if (comp.block && comp.lot) {
                              const composite = comp.block + '-' + comp.lot + (comp.qualifier || '');
                              const prop = properties.find(p => p.property_composite_key === composite);
                              return prop?.property_location || '-';
                            }
                            return '-';
                          })()}
                        </td>
                      ))}
                    </tr>

                    {/* Lot Size (Acres) */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Lot Size (Acres)</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">
                        {(() => {
                          if (vacantLandSubject.block && vacantLandSubject.lot) {
                            const composite = vacantLandSubject.block + '-' + vacantLandSubject.lot + (vacantLandSubject.qualifier || '');
                            const prop = properties.find(p => p.property_composite_key === composite);
                            return prop?.asset_lot_acre ? parseFloat(prop.asset_lot_acre).toFixed(2) : '-';
                          }
                          return '-';
                        })()}
                      </td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">
                          {(() => {
                            if (comp.block && comp.lot) {
                              const composite = comp.block + '-' + comp.lot + (comp.qualifier || '');
                              const prop = properties.find(p => p.property_composite_key === composite);
                              return prop?.asset_lot_acre ? parseFloat(prop.asset_lot_acre).toFixed(2) : '-';
                            }
                            return '-';
                          })()}
                        </td>
                      ))}
                    </tr>

                    {/* Zoning */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Zoning</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">
                        {(() => {
                          if (vacantLandSubject.block && vacantLandSubject.lot) {
                            const composite = vacantLandSubject.block + '-' + vacantLandSubject.lot + (vacantLandSubject.qualifier || '');
                            const prop = properties.find(p => p.property_composite_key === composite);
                            return prop?.property_zoning || '-';
                          }
                          return '-';
                        })()}
                      </td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">
                          {(() => {
                            if (comp.block && comp.lot) {
                              const composite = comp.block + '-' + comp.lot + (comp.qualifier || '');
                              const prop = properties.find(p => p.property_composite_key === composite);
                              return prop?.property_zoning || '-';
                            }
                            return '-';
                          })()}
                        </td>
                      ))}
                    </tr>

                    {/* Sales Price */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Sales Price</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">
                        {(() => {
                          if (vacantLandSubject.block && vacantLandSubject.lot) {
                            const composite = vacantLandSubject.block + '-' + vacantLandSubject.lot + (vacantLandSubject.qualifier || '');
                            const prop = properties.find(p => p.property_composite_key === composite);
                            return prop?.sales_price ? '$' + parseInt(prop.sales_price).toLocaleString() : '-';
                          }
                          return '-';
                        })()}
                      </td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">
                          {(() => {
                            if (comp.block && comp.lot) {
                              const composite = comp.block + '-' + comp.lot + (comp.qualifier || '');
                              const prop = properties.find(p => p.property_composite_key === composite);
                              return prop?.sales_price ? '$' + parseInt(prop.sales_price).toLocaleString() : '-';
                            }
                            return '-';
                          })()}
                        </td>
                      ))}
                    </tr>

                    {/* Sales Date */}
                    <tr className="border-b hover:bg-gray-50">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Sales Date</td>
                      <td className="px-3 py-2 text-center bg-slate-50 text-xs">
                        {(() => {
                          if (vacantLandSubject.block && vacantLandSubject.lot) {
                            const composite = vacantLandSubject.block + '-' + vacantLandSubject.lot + (vacantLandSubject.qualifier || '');
                            const prop = properties.find(p => p.property_composite_key === composite);
                            return prop?.sales_date ? new Date(prop.sales_date).toLocaleDateString() : '-';
                          }
                          return '-';
                        })()}
                      </td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-50 text-xs border-l border-gray-300">
                          {(() => {
                            if (comp.block && comp.lot) {
                              const composite = comp.block + '-' + comp.lot + (comp.qualifier || '');
                              const prop = properties.find(p => p.property_composite_key === composite);
                              return prop?.sales_date ? new Date(prop.sales_date).toLocaleDateString() : '-';
                            }
                            return '-';
                          })()}
                        </td>
                      ))}
                    </tr>

                    {/* Price Per Acre */}
                    <tr className="border-b hover:bg-gray-50 font-semibold">
                      <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-gray-900 border-r-2 border-gray-300">Price Per Acre</td>
                      <td className="px-3 py-2 text-center bg-slate-100 text-xs font-semibold">
                        {(() => {
                          if (vacantLandSubject.block && vacantLandSubject.lot) {
                            const composite = vacantLandSubject.block + '-' + vacantLandSubject.lot + (vacantLandSubject.qualifier || '');
                            const prop = properties.find(p => p.property_composite_key === composite);
                            if (prop?.sales_price && prop?.asset_lot_acre && parseFloat(prop.asset_lot_acre) > 0) {
                              const pricePerAcre = parseFloat(prop.sales_price) / parseFloat(prop.asset_lot_acre);
                              return '$' + Math.round(pricePerAcre).toLocaleString();
                            }
                          }
                          return '-';
                        })()}
                      </td>
                      {vacantLandComps.slice(0, 3).map((comp, idx) => (
                        <td key={idx} className="px-3 py-2 text-center bg-blue-100 text-xs font-semibold border-l border-gray-300">
                          {(() => {
                            if (comp.block && comp.lot) {
                              const composite = comp.block + '-' + comp.lot + (comp.qualifier || '');
                              const prop = properties.find(p => p.property_composite_key === composite);
                              if (prop?.sales_price && prop?.asset_lot_acre && parseFloat(prop.asset_lot_acre) > 0) {
                                const pricePerAcre = parseFloat(prop.sales_price) / parseFloat(prop.asset_lot_acre);
                                return '$' + Math.round(pricePerAcre).toLocaleString();
                              }
                            }
                            return '-';
                          })()}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Evaluate Button */}
              <div className="px-4 py-4 border-t border-gray-200 bg-gray-50">
                <button
                  onClick={() => {
                    setVacantLandEvaluating(true);
                    setTimeout(() => {
                      setVacantLandResult(125000);
                      setVacantLandEvaluating(false);
                    }, 1000);
                  }}
                  disabled={!vacantLandSubject.block || !vacantLandSubject.lot || vacantLandEvaluating}
                  className="w-full px-4 py-2 bg-blue-500 text-white rounded font-medium text-sm hover:bg-blue-600 disabled:bg-gray-300 disabled:cursor-not-allowed"
                >
                  {vacantLandEvaluating ? 'Evaluating...' : 'Evaluate & Calculate Land Value'}
                </button>
              </div>

              {/* Results */}
              {vacantLandResult && (
                <div className="px-4 py-4 bg-blue-50 border-t border-blue-200">
                  <p className="text-sm font-semibold text-blue-900">Estimated Land Value</p>
                  <p className="text-3xl font-bold text-blue-700 mt-2">
                    ${vacantLandResult.toLocaleString('en-US', {maximumFractionDigits: 0})}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

      </div>

      {/* Scan Masked Sales Modal — Sales Pool window (user-selected dates) */}
      <ScanMaskedSalesModal
        isOpen={showMaskedModal}
        onClose={() => setShowMaskedModal(false)}
        properties={properties}
        jobData={jobData}
        dateRange={{
          fromYear: compFilters.salesDateStart
            ? new Date(compFilters.salesDateStart).getFullYear()
            : undefined,
          toDate: compFilters.salesDateEnd || null,
        }}
        normalizeToYear={marketLandData?.normalization_config?.normalizeToYear || 2025}
        surfaceLabel="Sales Pool"
        onSaved={(res) => {
          // Surgical patch: update only the changed properties in memory
          if (patchPropertiesWithMarketAnalysis && res?.changed > 0) {
            console.log(`🔧 Surgical patch: unmasked ${res.saved}, skipped ${res.skipped}`);
            setPatchToast({ type: 'loading', message: '🔧 Updating CME data...' });
            patchPropertiesWithMarketAnalysis().then(() => {
              setPatchToast({ type: 'success', message: '✅ CME data refreshed instantly!' });
              setTimeout(() => setPatchToast(null), 3000);
            }).catch(err => {
              setPatchToast({ type: 'error', message: '❌ Patch failed: ' + err.message });
              setTimeout(() => setPatchToast(null), 5000);
            });
          }
        }}
      />

      {/* Manual Sales Modal — Microsystems unmask feature */}
      <ManualSalesModal
        isOpen={showManualSalesModal}
        onClose={() => setShowManualSalesModal(false)}
        jobData={jobData}
        properties={properties}
        onSaved={(res) => {
          // Surgical patch: update only the changed properties in memory
          if (patchPropertiesWithMarketAnalysis && res?.count > 0) {
            console.log(`🔧 Surgical patch: updated ${res.count} manual sales`);
            setPatchToast({ type: 'loading', message: '🔧 Updating CME data...' });
            patchPropertiesWithMarketAnalysis().then(() => {
              setPatchToast({ type: 'success', message: '✅ CME data refreshed instantly!' });
              setTimeout(() => setPatchToast(null), 3000);
            }).catch(err => {
              setPatchToast({ type: 'error', message: '❌ Patch failed: ' + err.message });
              setTimeout(() => setPatchToast(null), 5000);
            });
          }
        }}
      />

      {/* Import Block/Lot/Qual Modal */}
      {showManualEntryModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full mx-4">
            <div className="px-6 py-4 border-b flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900">Import Block/Lot/Qual</h3>
              <button
                onClick={() => setShowManualEntryModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <h4 className="text-sm font-semibold text-blue-900 mb-2">Expected Columns</h4>
                <p className="text-sm text-blue-800 mb-2">
                  Your CSV or Excel file should contain the following columns:
                </p>
                <ul className="text-sm text-blue-700 list-disc list-inside space-y-1">
                  <li><strong>ccdd</strong> — County/District code (optional)</li>
                  <li><strong>block</strong> — Block number (required)</li>
                  <li><strong>lot</strong> — Lot number (required)</li>
                  <li><strong>qualifier</strong> — Qualifier (optional)</li>
                  <li><strong>location</strong> — Property address (optional)</li>
                </ul>
              </div>

              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
                <p className="text-xs text-yellow-800">
                  <strong>Note:</strong> Only Card 1 (BRT) or M/Main (Microsystems) properties will be matched.
                </p>
              </div>

              <div className="pt-2">
                <label className="block text-sm font-medium text-gray-700 mb-2">Select File</label>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={async (e) => {
                    const file = e.target.files[0];
                    if (!file) return;

                    try {
                      const data = await file.arrayBuffer();
                      const workbook = XLSX.read(data);
                      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
                      const jsonData = XLSX.utils.sheet_to_json(worksheet);

                      // Map columns (case-insensitive)
                      const imported = jsonData.map(row => {
                        const block = row.Block || row.block || row.BLOCK || '';
                        const lot = row.Lot || row.lot || row.LOT || '';
                        const qualifier = row.Qualifier || row.qualifier || row.QUALIFIER || row.Qual || row.qual || '';
                        if (!block || !lot) return null;
                        return `${block}-${lot}${qualifier ? `-${qualifier}` : ''}`;
                      }).filter(key => key);

                      setManualProperties(prev => {
                        const combined = [...new Set([...prev, ...imported])];
                        return combined;
                      });

                      setShowManualEntryModal(false);
                      alert(`Imported ${imported.length} properties`);
                    } catch (error) {
                      console.error('Error importing file:', error);
                      alert('Failed to import file. Please check the format.');
                    }
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded focus:ring-2 focus:ring-blue-500 text-sm file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-sm file:font-medium file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t flex justify-end">
              <button
                onClick={() => setShowManualEntryModal(false)}
                className="px-4 py-2 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pre-Evaluate readiness modal: shown on FIRST evaluate per session if config or adjustments not saved */}
      {preEvalCheck && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60]">
          <div className="bg-white rounded-lg p-6 max-w-lg w-full mx-4 shadow-xl">
            <div className="flex items-start gap-3 mb-4">
              <div className="text-amber-500 text-3xl leading-none">⚠️</div>
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Setup required before evaluating</h3>
                <p className="text-sm text-gray-600 mt-1">
                  A few quick clicks before you run the first evaluation on this job:
                </p>
              </div>
            </div>

            <ul className="space-y-2 mb-5">
              <li className="flex items-start gap-2 text-sm">
                <span className={preEvalCheck.configMissing ? 'text-red-500' : 'text-green-600'}>
                  {preEvalCheck.configMissing ? '✗' : '✓'}
                </span>
                <span className="text-gray-800">
                  <strong>Save Adjustments Configuration</strong> — open <em>Adjustments → Configuration</em> and click <strong>Save Configuration</strong>.
                  This maps vendor codes (garage, det garage, pool, barn, etc.) so the parser can populate derived fields.
                </span>
              </li>
              <li className="flex items-start gap-2 text-sm">
                <span className={preEvalCheck.adjustmentsMissing ? 'text-red-500' : 'text-green-600'}>
                  {preEvalCheck.adjustmentsMissing ? '✗' : '✓'}
                </span>
                <span className="text-gray-800">
                  <strong>Save Adjustments Grid</strong> — open <em>Adjustments → Adjustment Grid</em> and click <strong>Save Adjustments</strong>.
                  This locks in bracket values used during evaluation.
                </span>
              </li>
              <li className="flex items-start gap-2 text-sm">
                <span className={preEvalCheck.conditionConfigMissing ? 'text-red-500' : 'text-green-600'}>
                  {preEvalCheck.conditionConfigMissing ? '✗' : '✓'}
                </span>
                <span className="text-gray-800">
                  <strong>Save Attribute Condition Config</strong> — open <em>Market Analysis → Attribute Cards</em> and save the interior/exterior condition baseline, better, and worse codes.
                  Without this, condition adjustments silently fall back to baseline (0) during evaluation.
                </span>
              </li>
            </ul>

            <div className="bg-blue-50 border border-blue-200 rounded p-3 text-xs text-blue-900 mb-5">
              After saving, return here and click <strong>Evaluate</strong> again.
              {' '}If derived fields (garage / det garage etc.) are still empty afterward,
              use the <strong>Reparse Source File</strong> button on the Configuration tab.
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  // Allow user to bypass for this session if they're sure
                  try { sessionStorage.setItem(`cme_eval_ack_${jobData?.id}`, '1'); } catch (_) {}
                  setPreEvalCheck(null);
                }}
                className="px-4 py-2 text-sm border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
              >
                Proceed anyway
              </button>
              <button
                onClick={() => {
                  setPreEvalCheck(null);
                  setActiveSubTab('adjustments');
                }}
                className="px-4 py-2 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 font-medium"
              >
                Go to Adjustments
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Surgical Patch Toast Notification */}
      {patchToast && (
        <div className="fixed bottom-6 right-6 z-50">
          <div className={`px-4 py-3 rounded-lg shadow-lg text-white text-sm font-medium ${
            patchToast.type === 'loading' ? 'bg-blue-500' :
            patchToast.type === 'success' ? 'bg-green-500' :
            'bg-red-500'
          } flex items-center gap-2`}>
            {patchToast.type === 'loading' && (
              <div className="animate-spin inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full" />
            )}
            {patchToast.type === 'success' && <span>✅</span>}
            {patchToast.type === 'error' && <span>❌</span>}
            <span>{patchToast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default SalesComparisonTab;
