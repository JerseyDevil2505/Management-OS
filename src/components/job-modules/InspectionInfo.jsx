import React, { useEffect, useMemo, useState } from 'react';
import { Database, CheckCircle, AlertCircle, TrendingUp, Users, FileText, Home, Calendar, FileDown, Settings, Save } from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import { supabase, parseDateLocal, formatDateLocalYMD } from '../../lib/supabaseClient';

const SETUP_CATEGORIES = [
  { key: 'entry', label: 'Entry (Interior)' },
  { key: 'estimation', label: 'Estimated' },
  { key: 'refusal', label: 'Refused' }
];

const STATUS_ORDER = ['Interior', 'Estimated', 'Other', 'Refused', 'Not Inspected'];

// BRT pads codes ('01'), Microsystems doesn't ('1'); compare numerics without leading zeros.
const normCode = (c) => {
  const s = String(c ?? '').trim().toUpperCase();
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;
};

const extractInfoByCodes = (codeDefs, vendor) => {
  if (!codeDefs) return [];
  const codes = [];
  if (vendor === 'Microsystems') {
    const fieldCodes = codeDefs.field_codes?.['140'];
    if (fieldCodes) {
      Object.entries(fieldCodes).forEach(([code, data]) => {
        codes.push({ code, description: data?.description || '' });
      });
    } else if (codeDefs.flat_lookup) {
      Object.entries(codeDefs.flat_lookup).forEach(([key, description]) => {
        if (key.startsWith('140') && key.length > 3) {
          const code = key.substring(3).trim().split(/\s+/)[0];
          if (code) codes.push({ code, description });
        }
      });
    }
  } else {
    const residential = (codeDefs.sections || codeDefs)?.['Residential'];
    let infoBySection = null;
    if (residential) {
      Object.values(residential).forEach(section => {
        if (section?.KEY === '53' || section?.DATA?.VALUE?.includes('INFO')) infoBySection = section;
      });
    }
    if (infoBySection?.MAP) {
      Object.values(infoBySection.MAP).forEach(item => {
        if (item?.DATA?.VALUE) codes.push({ code: item.KEY || item.DATA.KEY, description: item.DATA.VALUE });
      });
    }
  }
  return codes;
};

const suggestCategory = (description) => {
  const d = String(description || '').toUpperCase();
  if (d.includes('REFUS')) return 'refusal';
  if (/INT\.?\s*INSP:?\s*NO/.test(d)) return '';
  if (/\bEST/.test(d)) return 'estimation';
  if (/INTERIOR|INT\.?\s*INSP|OWNER|SPOUSE|TENANT|AGENT/.test(d)) return 'entry';
  return '';
};

const InspectionInfo = ({ jobData, properties = [], inspectionData = [] }) => {
  const vendorType = jobData?.vendor_type || 'BRT';

  // Read the setup fresh: JobContainer's jobData is cached for the whole session.
  const [savedConfig, setSavedConfig] = useState(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [editingSetup, setEditingSetup] = useState(false);
  const [draftAssign, setDraftAssign] = useState({});
  const [savingSetup, setSavingSetup] = useState(false);
  const [setupError, setSetupError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!jobData?.id) return;
      const { data, error } = await supabase
        .from('jobs')
        .select('infoby_category_config')
        .eq('id', jobData.id)
        .single();
      if (cancelled) return;
      setSavedConfig(error ? (jobData?.infoby_category_config || {}) : (data?.infoby_category_config || {}));
      setConfigLoaded(true);
    };
    load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobData?.id]);

  const infoByCodes = useMemo(
    () => extractInfoByCodes(jobData?.parsed_code_definitions, vendorType),
    [jobData?.parsed_code_definitions, vendorType]
  );

  const codeDescriptions = useMemo(() => {
    const map = {};
    infoByCodes.forEach(c => { map[normCode(c.code)] = c.description; });
    return map;
  }, [infoByCodes]);

  const isConfigured = !!savedConfig && SETUP_CATEGORIES.some(c => (savedConfig[c.key] || []).length > 0);
  const showSetup = configLoaded && (!isConfigured || editingSetup);

  useEffect(() => {
    if (!showSetup) return;
    const next = {};
    infoByCodes.forEach(({ code, description }) => {
      if (isConfigured) {
        const n = normCode(code);
        const hit = ['refusal', 'entry', 'estimation'].find(k => (savedConfig[k] || []).some(c => normCode(c) === n));
        next[code] = hit || '';
      } else {
        next[code] = suggestCategory(description);
      }
    });
    setDraftAssign(next);
    setSetupError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showSetup, infoByCodes]);

  const saveSetup = async () => {
    if (!jobData?.id) return;
    setSavingSetup(true);
    setSetupError('');
    const chosen = { entry: [], estimation: [], refusal: [] };
    Object.entries(draftAssign).forEach(([code, cat]) => { if (cat) chosen[cat].push(code); });
    if (chosen.entry.length + chosen.estimation.length + chosen.refusal.length === 0) {
      setSetupError('Assign at least one code before saving.');
      setSavingSetup(false);
      return;
    }
    // Shared with Production Tracker: keep its other categories intact.
    const newConfig = {
      ...(savedConfig || {}),
      ...chosen,
      vendor_type: vendorType,
      last_updated: new Date().toISOString()
    };
    const { error } = await supabase
      .from('jobs')
      .update({ infoby_category_config: newConfig })
      .eq('id', jobData.id);
    setSavingSetup(false);
    if (error) {
      setSetupError(error.message || 'Could not save the setup.');
      return;
    }
    setSavedConfig(newConfig);
    setEditingSetup(false);
  };
  // Year filter — gates everything on inspection_measure_date year so a measure
  // done in a prior year doesn't count toward this year's entry rate (matches
  // how the state audits annual reassessment compliance).
  const [selectedYear, setSelectedYear] = useState('all');

  // Build the list of years that actually appear in the data (by measure_date)
  const availableYears = useMemo(() => {
    const years = new Set();
    (properties || []).forEach(p => {
      if (p.inspection_measure_date) {
        const d = parseDateLocal(p.inspection_measure_date);
        const y = d ? d.getFullYear() : NaN;
        if (!Number.isNaN(y)) years.add(y);
      }
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [properties]);

  // Apply the year gate before any metric is computed.
  const yearFilteredProperties = useMemo(() => {
    if (selectedYear === 'all' || !selectedYear) return properties;
    const target = parseInt(selectedYear, 10);
    return (properties || []).filter(p => {
      if (!p.inspection_measure_date) return false;
      const d = parseDateLocal(p.inspection_measure_date);
      return d ? d.getFullYear() === target : false;
    });
  }, [properties, selectedYear]);
  // Extract refusal codes from parsed code definitions
  const getRefusalCodesFromCodeFile = () => {
    const vendor = jobData?.vendor_type || 'BRT';
    const refusalCodes = [];

    // First try to get from infoby_category_config (ProductionTracker)
    if (savedConfig?.refusal) {
      return savedConfig.refusal;
    }

    // Otherwise extract from parsed_code_definitions (code file)
    const codeDefs = jobData?.parsed_code_definitions;
    if (!codeDefs) return refusalCodes;

    // Helper to scan a section's entries (and their nested MAP) for REFUSED descriptions
    const scanForRefusedCodes = (section) => {
      if (!section || typeof section !== 'object') return;
      Object.values(section).forEach(item => {
        // Check top-level entry
        if (item?.DATA?.VALUE && item.DATA.VALUE.toUpperCase().includes('REFUSED')) {
          const code = item.KEY || item.DATA.KEY;
          if (code) refusalCodes.push(code);
        }
        // Check nested MAP entries (e.g. INFO. BY subsection contains the actual codes)
        if (item?.MAP && typeof item.MAP === 'object') {
          Object.values(item.MAP).forEach(subItem => {
            if (subItem?.DATA?.VALUE && subItem.DATA.VALUE.toUpperCase().includes('REFUSED')) {
              const code = subItem.KEY || subItem.DATA.KEY;
              if (code) refusalCodes.push(code);
            }
          });
        }
      });
    };

    if (vendor === 'BRT') {
      // BRT: Look in Residential section for "REFUSED" descriptions
      const residentialSection = codeDefs.sections?.['Residential'] || {};
      scanForRefusedCodes(residentialSection);
    } else if (vendor === 'Microsystems') {
      // Microsystems: Look for "REFUSED" in any section
      const sections = codeDefs.sections || {};
      Object.values(sections).forEach(section => {
        scanForRefusedCodes(section);
      });
    }

    return refusalCodes;
  };

  const refusalCodes = getRefusalCodesFromCodeFile();
  const vendor = jobData?.vendor_type || 'BRT';

  const metrics = useMemo(() => {
    if (!yearFilteredProperties || yearFilteredProperties.length === 0) {
      return {
        totalProperties: 0,
        inspected: 0,
        notInspected: 0,
        entryRate: 0,
        improvedTotal: 0,
        improvedInspected: 0,
        improvedNotInspected: 0,
        improvedEntryRate: 0,
        interiorEntries: 0,
        improvedInteriorEntries: 0,
        improvedInteriorRate: 0,
        byClass: {},
        byVCS: {},
        missingInspections: [],
        inspectorBreakdown: {}
      };
    }

    let inspected = 0;
    let notInspected = 0;
    let improvedTotal = 0;
    let improvedInspected = 0;
    let improvedNotInspected = 0;
    let interiorEntries = 0;          // entries whose info_by_code is in the configured "entry" category
    let improvedInteriorEntries = 0;  // same, restricted to improved properties
    const residentialEntryDates = [];
    let mostRecentInteriorEntry = null;
    const entryCodes = savedConfig?.entry || [];
    const byClass = {};
    const byVCS = {};
    const missingInspections = [];
    const inspectorBreakdown = {};

    yearFilteredProperties.forEach(prop => {
      const propertyClass = prop.property_m4_class || 'Unknown';
      if (!byClass[propertyClass]) {
        byClass[propertyClass] = { total: 0, inspected: 0, improvedTotal: 0, improvedInspected: 0 };
      }
      byClass[propertyClass].total++;

      // Determine VCS category
      const vcsCode = prop.new_vcs || prop.vcs_code || '';
      let vcsCategory = 'residential';
      if (vcsCode === '00' || vcsCode.toUpperCase() === 'VACANT') {
        vcsCategory = 'vacant';
      } else if (vcsCode.toUpperCase() === 'COMM' || propertyClass?.toUpperCase().includes('COMM')) {
        vcsCategory = 'commercial';
      }

      // Only include residential for VCS breakdown
      const isResidential = vcsCategory === 'residential';
      if (isResidential) {
        const vcsLabel = vcsCode || 'Unknown';
        if (!byVCS[vcsLabel]) {
          byVCS[vcsLabel] = { total: 0, inspected: 0, refusals: 0 };
        }
        byVCS[vcsLabel].total++;
      }

      // Entry = has list_by + list_date (BRT: LISTBY/LISTDT, Microsystems: Insp By/Insp Date)
      const hasListBy = prop.inspection_list_by && prop.inspection_list_by.trim();
      const hasListDate = prop.inspection_list_date;
      const hasEntry = hasListBy && hasListDate;

      // Both vendors' processors store the info-by code in inspection_info_by.
      const infoByCode = prop.inspection_info_by;
      const hasRefusal = infoByCode && refusalCodes.includes(infoByCode);

      // Improved property = has improvement value > 0
      const improvementValue = parseFloat(prop.values_cama_improvement || prop.values_mod_improvement || 0);
      const isImproved = improvementValue > 0;

      if (isImproved) {
        improvedTotal++;
        byClass[propertyClass].improvedTotal++;
      }

      // Refusals have list_by/list_date but should NOT count as entries
      if (hasRefusal) {
        notInspected++;
        if (isImproved) {
          improvedNotInspected++;
        }

        // Track refusals in VCS breakdown
        if (isResidential) {
          const vcsLabel = vcsCode || 'Unknown';
          byVCS[vcsLabel].refusals++;
        }

        // Track inspector who recorded the refusal
        if (hasListBy) {
          const inspector = prop.inspection_list_by.trim();
          if (!inspectorBreakdown[inspector]) {
            inspectorBreakdown[inspector] = 0;
          }
          inspectorBreakdown[inspector]++;
        }

        // Track in missing list
        if (missingInspections.length < 500) {
          missingInspections.push({
            block: prop.property_block || '',
            lot: prop.property_lot || '',
            qualifier: prop.property_qualifier || '',
            location: prop.property_location || '',
            class: propertyClass,
            owner: prop.owner_name || '',
            isImproved,
            isRefusal: true
          });
        }
      } else if (hasEntry) {
        inspected++;
        byClass[propertyClass].inspected++;

        // Interior-entry tally: only when info_by_code is in the configured entry category.
        // If no entry codes are configured, treat any non-refusal listing as interior.
        const infoByForInterior = prop.inspection_info_by;
        const isInteriorEntry = entryCodes.length > 0
          ? (infoByForInterior && entryCodes.includes(infoByForInterior))
          : true;
        if (isInteriorEntry) {
          interiorEntries++;
        }

        if (isResidential) {
          const vcsLabel = vcsCode || 'Unknown';
          byVCS[vcsLabel].inspected++;
        }

        if (isImproved) {
          improvedInspected++;
          byClass[propertyClass].improvedInspected++;
          if (isInteriorEntry) {
            improvedInteriorEntries++;
          }
        }

        // Track residential (2/3A) dates for average measured + most recent interior entry
        const isResClass = propertyClass === '2' || propertyClass === '3A';
        if (isResClass) {
          // Average inspected date uses measure_date
          if (prop.inspection_measure_date) {
            const d = parseDateLocal(prop.inspection_measure_date);
            if (d) residentialEntryDates.push(d);
          }

          // Most recent interior entry uses list_date
          if (hasListDate) {
            const infoByCode = prop.inspection_info_by;
            // If entry codes are configured, use them; otherwise any entry counts
            const isInterior = entryCodes.length > 0
              ? (infoByCode && entryCodes.includes(infoByCode))
              : hasEntry;
            if (isInterior) {
              const entryDate = parseDateLocal(prop.inspection_list_date);
              if (entryDate && (!mostRecentInteriorEntry || entryDate > mostRecentInteriorEntry)) {
                mostRecentInteriorEntry = entryDate;
              }
            }
          }
        }

        // Track inspector by list_by
        const inspector = prop.inspection_list_by.trim();
        if (!inspectorBreakdown[inspector]) {
          inspectorBreakdown[inspector] = 0;
        }
        inspectorBreakdown[inspector]++;
      } else {
        notInspected++;
        if (isImproved) {
          improvedNotInspected++;
        }

        // Track missing - limit to first 500 for display
        if (missingInspections.length < 500) {
          missingInspections.push({
            block: prop.property_block || '',
            lot: prop.property_lot || '',
            qualifier: prop.property_qualifier || '',
            location: prop.property_location || '',
            class: propertyClass,
            owner: prop.owner_name || '',
            isImproved,
            isRefusal: false
          });
        }
      }
    });

    const entryRate = properties.length > 0
      ? ((inspected / properties.length) * 100).toFixed(1)
      : 0;

    const improvedEntryRate = improvedTotal > 0
      ? ((improvedInspected / improvedTotal) * 100).toFixed(1)
      : 0;

    // Calculate average inspection date for residential (Class 2/3A)
    let avgInspectionDate = null;
    if (residentialEntryDates.length > 0) {
      const totalMs = residentialEntryDates.reduce((sum, d) => sum + d.getTime(), 0);
      avgInspectionDate = new Date(totalMs / residentialEntryDates.length);
    }

    const improvedInteriorRate = improvedTotal > 0
      ? ((improvedInteriorEntries / improvedTotal) * 100).toFixed(1)
      : 0;

    return {
      totalProperties: yearFilteredProperties.length,
      inspected,
      notInspected,
      entryRate: parseFloat(entryRate),
      improvedTotal,
      improvedInspected,
      improvedNotInspected,
      improvedEntryRate: parseFloat(improvedEntryRate),
      interiorEntries,
      improvedInteriorEntries,
      improvedInteriorRate: parseFloat(improvedInteriorRate),
      byClass,
      byVCS,
      missingInspections,
      inspectorBreakdown,
      avgInspectionDate,
      mostRecentInteriorEntry
    };
  }, [yearFilteredProperties, refusalCodes, vendor, jobData, savedConfig]);

  // Latest inspection_data row per parcel (Production Tracker jobs only) wins over the file fields.
  const inspectionOverlay = useMemo(() => {
    const map = new Map();
    (inspectionData || []).forEach(row => {
      const key = row.property_composite_key;
      if (!key) return;
      const prev = map.get(key);
      if (!prev || (row.file_version || 0) >= (prev.file_version || 0)) map.set(key, row);
    });
    return map;
  }, [inspectionData]);

  // Report scope: improved main-card parcels with building class > 10.
  const statusParcels = useMemo(() => {
    if (!isConfigured) return [];
    const sets = {};
    ['entry', 'estimation', 'refusal'].forEach(k => {
      sets[k] = new Set((savedConfig[k] || []).map(normCode));
    });
    return (properties || [])
      .filter(p => p._isMainCard !== false)
      .filter(p => parseFloat(p.values_cama_improvement || p.values_mod_improvement || 0) > 0)
      .filter(p => parseInt(p.asset_building_class, 10) > 10)
      .map(p => {
        const insp = inspectionOverlay.get(p.property_composite_key);
        const measureBy = (insp ? insp.measure_by : p.inspection_measure_by) || '';
        const measureDate = (insp ? insp.measure_date : p.inspection_measure_date) || null;
        const listBy = (insp ? insp.list_by : p.inspection_list_by) || '';
        const listDate = (insp ? insp.list_date : p.inspection_list_date) || null;
        const infoBy = String((insp ? insp.info_by_code : p.inspection_info_by) || '').trim();
        const n = normCode(infoBy);
        let status;
        if (infoBy && sets.refusal.has(n)) status = 'Refused';
        else if (infoBy && sets.entry.has(n)) status = 'Interior';
        else if (infoBy && sets.estimation.has(n)) status = 'Estimated';
        else if (infoBy || measureDate || listBy.trim()) status = 'Other';
        else status = 'Not Inspected';
        const md = measureDate ? parseDateLocal(measureDate) : null;
        return {
          block: p.property_block || '',
          lot: p.property_lot || '',
          qualifier: p.property_qualifier || '',
          card: p.property_addl_card || '',
          location: p.property_location || '',
          owner: p.owner_name || '',
          propertyClass: p.property_m4_class || '',
          buildingClass: p.asset_building_class || '',
          measureBy: measureBy.trim(),
          measureDate,
          listBy: listBy.trim(),
          listDate,
          infoBy,
          infoByDescription: infoBy ? (codeDescriptions[n] || '') : '',
          interior: status === 'Interior',
          status,
          year: md && !Number.isNaN(md.getFullYear()) ? md.getFullYear() : null,
          overrideReason: insp?.override_applied ? (insp.override_reason || 'Override') : ''
        };
      });
  }, [properties, isConfigured, savedConfig, inspectionOverlay, codeDescriptions]);

  const filteredStatusParcels = useMemo(() => {
    if (selectedYear === 'all' || !selectedYear) return statusParcels;
    const target = parseInt(selectedYear, 10);
    return statusParcels.filter(p => p.year === target);
  }, [statusParcels, selectedYear]);

  const statusSummary = useMemo(() => {
    const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, 0]));
    filteredStatusParcels.forEach(p => { counts[p.status]++; });
    return { total: filteredStatusParcels.length, counts };
  }, [filteredStatusParcels]);

  // Always all years, so each year's row can be compared side by side.
  const statusByYear = useMemo(() => {
    const rows = {};
    statusParcels.forEach(p => {
      const key = p.year ?? 'No Date';
      if (!rows[key]) rows[key] = { year: key, total: 0, ...Object.fromEntries(STATUS_ORDER.map(s => [s, 0])) };
      rows[key].total++;
      rows[key][p.status]++;
    });
    return Object.values(rows).sort((a, b) => {
      if (a.year === 'No Date') return 1;
      if (b.year === 'No Date') return -1;
      return b.year - a.year;
    });
  }, [statusParcels]);

  const pct = (n, d) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : '0.0%');

  const setupCodeLines = SETUP_CATEGORIES.map(({ key, label }) => {
    const list = (savedConfig?.[key] || []).map(c => {
      const desc = codeDescriptions[normCode(c)];
      return desc ? `${c} ${desc}` : String(c);
    });
    return [label, list.length ? list.join(', ') : '—'];
  });

  const sortedClasses = Object.entries(metrics.byClass)
    .sort(([a], [b]) => a.localeCompare(b));

  const sortedVCS = Object.entries(metrics.byVCS)
    .sort(([a], [b]) => {
      // Sort with 'Unknown' last
      if (a === 'Unknown') return 1;
      if (b === 'Unknown') return -1;
      return a.localeCompare(b);
    });

  const sortedInspectors = Object.entries(metrics.inspectorBreakdown)
    .sort(([, a], [, b]) => b - a);

  // PDF export — annual reassessment audit snapshot for LOJIK clients to
  // submit to the state. Mirrors the styling used in AppealsSummary.
  const exportPDF = async () => {
    if (!yearFilteredProperties || yearFilteredProperties.length === 0) return;

    const { default: jsPDF } = await import('jspdf');
    const { default: autoTable } = await import('jspdf-autotable');

    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 36;
    const lojikBlue = [0, 102, 204];

    const yearLbl = selectedYear === 'all' ? 'All Years' : String(selectedYear);
    const jobName = jobData?.job_name || jobData?.name || 'Job';
    const ccdd = jobData?.ccdd_code ? ` (${jobData.ccdd_code})` : '';

    // Try to load logo
    let logoDataUrl = null;
    try {
      const response = await fetch('/lojik-logo.PNG');
      const blob = await response.blob();
      logoDataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
    } catch (err) {
      console.warn('Could not load logo:', err);
    }

    // Draw all header TEXT first (so PNG state corruption can't affect it).
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(17, 24, 39); // gray-900
    doc.text('Inspection Info Report', pageWidth - margin, margin + 18, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(55, 65, 81);
    doc.text(`${jobName}${ccdd}`, pageWidth - margin, margin + 34, { align: 'right' });
    doc.text(`Year: ${yearLbl}`, pageWidth - margin, margin + 48, { align: 'right' });
    doc.text(`Generated: ${new Date().toLocaleDateString()}`, pageWidth - margin, margin + 62, { align: 'right' });

    // Divider
    doc.setDrawColor(0, 102, 204);
    doc.setLineWidth(1.5);
    doc.line(margin, margin + 74, pageWidth - margin, margin + 74);

    // Subtitle
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(75, 85, 99);
    doc.text(
      'Annual reassessment inspection summary — gated on measure date',
      margin,
      margin + 88
    );

    // Logo LAST (PNG → JPEG via canvas to strip alpha and avoid GState leak)
    let logoRendered = false;
    if (logoDataUrl) {
      try {
        const img = await new Promise((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = reject;
          i.src = logoDataUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 360;
        canvas.height = img.naturalHeight || 160;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.95);
        doc.addImage(jpegDataUrl, 'JPEG', margin, margin, 90, 40);
        logoRendered = true;
      } catch (err) {
        console.warn('Logo render failed, falling back to text:', err);
      }
    }
    if (!logoRendered) {
      doc.setTextColor(0, 102, 204);
      doc.setFontSize(18);
      doc.setFont('helvetica', 'bold');
      doc.text('LOJIK', margin, margin + 26);
    }

    // Summary metrics table
    const fmtDate = (d) => d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
    const summaryRows = [
      ['Total Properties (filtered)', metrics.totalProperties.toLocaleString()],
      ['Improved Properties', metrics.improvedTotal.toLocaleString()],
      ['Improved Entries', metrics.improvedInspected.toLocaleString()],
      ['Improved No Entry', metrics.improvedNotInspected.toLocaleString()],
      ['Improved Entry Rate', `${metrics.improvedEntryRate}%`],
      ['Improved Interior Entries', `${metrics.improvedInteriorEntries.toLocaleString()} / ${metrics.improvedTotal.toLocaleString()} (${metrics.improvedInteriorRate}%)`],
      ['Avg Measured Date (2/3A)', fmtDate(metrics.avgInspectionDate)],
      ['Latest Interior Entry (2/3A)', fmtDate(metrics.mostRecentInteriorEntry)]
    ];

    autoTable(doc, {
      head: [['Metric', 'Value']],
      body: summaryRows,
      startY: margin + 100,
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5 },
      headStyles: { fillColor: lojikBlue, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 220 },
        1: { halign: 'right' }
      },
      didParseCell: (data) => { if (data.section !== 'body') return; }
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    doc.text('Inspection Status — Improved, Building Class > 10', margin, doc.lastAutoTable.finalY + 22);

    autoTable(doc, {
      head: [['Status', 'Parcels', '% of Total']],
      body: [
        ...STATUS_ORDER.map(s => [s, statusSummary.counts[s].toLocaleString(), pct(statusSummary.counts[s], statusSummary.total)]),
        ['Total', statusSummary.total.toLocaleString(), statusSummary.total ? '100.0%' : '0.0%']
      ],
      startY: doc.lastAutoTable.finalY + 28,
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5 },
      headStyles: { fillColor: lojikBlue, textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 220 }, 1: { halign: 'right' }, 2: { halign: 'right' } },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === STATUS_ORDER.length) data.cell.styles.fontStyle = 'bold';
      }
    });

    autoTable(doc, {
      head: [['Info-By Setup', 'Codes']],
      body: setupCodeLines,
      startY: doc.lastAutoTable.finalY + 10,
      margin: { left: margin, right: margin },
      styles: { fontSize: 8, cellPadding: 4, lineColor: [220, 220, 220], lineWidth: 0.5 },
      headStyles: { fillColor: [107, 114, 128], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 120 } }
    });

    if (statusByYear.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(17, 24, 39);
      doc.text('By Inspection Year (measure date, all years)', margin, doc.lastAutoTable.finalY + 22);

      autoTable(doc, {
        head: [['Year', 'Parcels', ...STATUS_ORDER, 'Interior %']],
        body: statusByYear.map(r => [
          String(r.year),
          r.total.toLocaleString(),
          ...STATUS_ORDER.map(s => r[s].toLocaleString()),
          pct(r.Interior, r.total)
        ]),
        startY: doc.lastAutoTable.finalY + 28,
        margin: { left: margin, right: margin },
        styles: { fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5 },
        headStyles: { fillColor: lojikBlue, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
        columnStyles: {
          0: { fontStyle: 'bold' },
          1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' },
          5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' }
        }
      });
    }

    // Property class breakdown
    const classBody = sortedClasses.map(([cls, data]) => {
      const rate = data.total > 0 ? ((data.inspected / data.total) * 100).toFixed(1) : '0.0';
      const imprRate = data.improvedTotal > 0
        ? ((data.improvedInspected / data.improvedTotal) * 100).toFixed(1)
        : '—';
      return [
        cls,
        data.total.toLocaleString(),
        data.inspected.toLocaleString(),
        `${rate}%`,
        data.improvedTotal.toLocaleString(),
        data.improvedTotal > 0 ? `${imprRate}%` : '—'
      ];
    });

    autoTable(doc, {
      head: [['Class', 'Total', 'Entries', 'Rate', 'Improved', 'Impr Rate']],
      body: classBody,
      startY: doc.lastAutoTable.finalY + 18,
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5 },
      headStyles: { fillColor: lojikBlue, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
      columnStyles: {
        0: { fontStyle: 'bold' },
        1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' },
        4: { halign: 'right' }, 5: { halign: 'right' }
      }
    });

    // VCS breakdown (residential)
    if (sortedVCS.length > 0) {
      const vcsBody = sortedVCS.map(([vcs, data]) => {
        const rate = data.total > 0 ? ((data.inspected / data.total) * 100).toFixed(1) : '0.0';
        return [
          vcs,
          data.total.toLocaleString(),
          data.inspected.toLocaleString(),
          `${rate}%`,
          data.refusals.toLocaleString()
        ];
      });

      autoTable(doc, {
        head: [['VCS Code', 'Total', 'Entries', 'Rate', 'Refusals']],
        body: vcsBody,
        startY: doc.lastAutoTable.finalY + 18,
        margin: { left: margin, right: margin },
        styles: { fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5 },
        headStyles: { fillColor: lojikBlue, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
        columnStyles: {
          0: { fontStyle: 'bold' },
          1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' },
          4: { halign: 'right' }
        }
      });
    }

    // Inspector breakdown
    if (sortedInspectors.length > 0) {
      const inspectorBody = sortedInspectors.map(([name, count]) => [
        name,
        count.toLocaleString(),
        metrics.inspected > 0 ? `${((count / metrics.inspected) * 100).toFixed(1)}%` : '0.0%'
      ]);

      autoTable(doc, {
        head: [['Inspector', 'Entries', '% of Total']],
        body: inspectorBody,
        startY: doc.lastAutoTable.finalY + 18,
        margin: { left: margin, right: margin },
        styles: { fontSize: 9, cellPadding: 5, lineColor: [220, 220, 220], lineWidth: 0.5 },
        headStyles: { fillColor: lojikBlue, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
        columnStyles: {
          0: { fontStyle: 'bold' },
          1: { halign: 'right' }, 2: { halign: 'right' }
        }
      });
    }

    // Page numbers
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(150, 150, 150);
      doc.text(
        `Page ${i} of ${pageCount}`,
        pageWidth - margin,
        doc.internal.pageSize.getHeight() - 18,
        { align: 'right' }
      );
    }

    const safeJob = jobName.replace(/[^a-z0-9]+/gi, '_');
    const filename = `Inspection_Info_${safeJob}_${yearLbl}_${formatDateLocalYMD(new Date()).replace(/-/g, '')}.pdf`;
    doc.save(filename);
  };

  const exportExcel = () => {
    if (statusParcels.length === 0) return;

    const yearLbl = selectedYear === 'all' ? 'All Years' : String(selectedYear);
    const jobName = jobData?.job_name || jobData?.name || 'Job';
    const headerStyle = {
      font: { bold: true, color: { rgb: 'FFFFFF' } },
      fill: { fgColor: { rgb: '0066CC' } },
      alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
      border: { bottom: { style: 'thin', color: { rgb: '999999' } } }
    };
    const boldStyle = { font: { bold: true } };
    const fmt = (d) => {
      if (!d) return '';
      const dt = parseDateLocal(d);
      return dt ? dt.toLocaleDateString('en-US') : '';
    };
    const styleRow = (ws, rowIdx, colCount, style) => {
      for (let c = 0; c < colCount; c++) {
        const ref = XLSX.utils.encode_cell({ r: rowIdx, c });
        if (ws[ref]) ws[ref].s = style;
      }
    };

    const summaryAoa = [
      ['Inspection Info Report'],
      ['Job', `${jobName}${jobData?.ccdd_code ? ` (${jobData.ccdd_code})` : ''}`],
      ['Year', yearLbl],
      ['Scope', 'Improved, building class > 10, main card'],
      ['Generated', new Date().toLocaleDateString('en-US')],
      [],
      ['Status', 'Parcels', '% of Total'],
      ...STATUS_ORDER.map(s => [s, statusSummary.counts[s], pct(statusSummary.counts[s], statusSummary.total)]),
      ['Total', statusSummary.total, statusSummary.total ? '100.0%' : '0.0%'],
      [],
      ['Info-By Setup', 'Codes'],
      ...setupCodeLines
    ];
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
    wsSummary['A1'].s = { font: { bold: true, sz: 14 } };
    styleRow(wsSummary, 6, 3, headerStyle);
    styleRow(wsSummary, 7 + STATUS_ORDER.length, 3, boldStyle);
    styleRow(wsSummary, 9 + STATUS_ORDER.length, 2, headerStyle);
    wsSummary['!cols'] = [{ wch: 26 }, { wch: 60 }, { wch: 12 }];

    const yearHeader = ['Year', 'Parcels', ...STATUS_ORDER, 'Interior %'];
    const yearAoa = [
      yearHeader,
      ...statusByYear.map(r => [String(r.year), r.total, ...STATUS_ORDER.map(s => r[s]), pct(r.Interior, r.total)])
    ];
    const wsYear = XLSX.utils.aoa_to_sheet(yearAoa);
    styleRow(wsYear, 0, yearHeader.length, headerStyle);
    wsYear['!cols'] = yearHeader.map((h, i) => ({ wch: i === 0 ? 10 : 13 }));

    const parcelHeader = ['Block', 'Lot', 'Qual', 'Card', 'Location', 'Owner', 'Class', 'Bldg Class',
      'Measure By', 'Measure Date', 'List By', 'List Date', 'Info By', 'Info By Description',
      'Interior', 'Status', 'Inspection Year', 'Override'];
    const parcelAoa = [
      parcelHeader,
      ...filteredStatusParcels.map(p => [
        p.block, p.lot, p.qualifier, p.card, p.location, p.owner, p.propertyClass, p.buildingClass,
        p.measureBy, fmt(p.measureDate), p.listBy, fmt(p.listDate), p.infoBy, p.infoByDescription,
        p.interior ? 'Y' : 'N', p.status, p.year ?? '', p.overrideReason
      ])
    ];
    const wsParcels = XLSX.utils.aoa_to_sheet(parcelAoa);
    styleRow(wsParcels, 0, parcelHeader.length, headerStyle);
    wsParcels['!cols'] = [8, 8, 8, 6, 28, 28, 7, 10, 11, 12, 9, 12, 8, 22, 9, 14, 10, 18].map(wch => ({ wch }));
    wsParcels['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: parcelAoa.length - 1, c: parcelHeader.length - 1 } }) };

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');
    XLSX.utils.book_append_sheet(wb, wsYear, 'By Year');
    XLSX.utils.book_append_sheet(wb, wsParcels, 'Parcels');

    const safeJob = jobName.replace(/[^a-z0-9]+/gi, '_');
    XLSX.writeFile(wb, `Inspection_Status_${safeJob}_${yearLbl.replace(/\s+/g, '_')}_${formatDateLocalYMD(new Date()).replace(/-/g, '')}.xlsx`);
  };

  if (!properties || properties.length === 0) {
    return (
      <div className="max-w-6xl mx-auto p-6">
        <div className="text-center text-gray-500 py-12">
          <Database className="w-16 h-16 mx-auto mb-4 text-gray-300" />
          <h3 className="text-lg font-semibold mb-2">No Property Data</h3>
          <p>Upload property data files to see inspection metrics.</p>
        </div>
      </div>
    );
  }

  const yearLabel = selectedYear === 'all' ? 'All Years' : selectedYear;

  if (!configLoaded) {
    return (
      <div className="max-w-6xl mx-auto p-6 text-sm text-gray-500">Loading info-by setup…</div>
    );
  }

  if (showSetup) {
    const counts = SETUP_CATEGORIES.reduce((acc, { key }) => {
      acc[key] = Object.values(draftAssign).filter(v => v === key).length;
      return acc;
    }, {});
    return (
      <div className="max-w-4xl mx-auto p-6">
        <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2 mb-1">
          <Settings className="w-5 h-5 text-blue-600" />
          Info-By Setup
        </h2>
        <p className="text-sm text-gray-600 mb-4">
          Tell Inspection Info what each info-by code means for this town. Codes left as <span className="font-medium">None</span> count
          as <span className="font-medium">Other</span> (inspected, no interior). Suggestions are pre-filled from the code descriptions — check them before saving.
          {!isConfigured && ' This must be saved before Inspection Info can be shown.'}
        </p>

        {infoByCodes.length === 0 ? (
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-sm text-yellow-800">
            No info-by codes were found in this job's code file. Upload the code file, then come back to this tab.
          </div>
        ) : (
          <>
            <div className="flex gap-2 mb-3 text-sm">
              <span className="px-3 py-1 rounded bg-green-50 border border-green-200 text-green-800">Entry: {counts.entry}</span>
              <span className="px-3 py-1 rounded bg-blue-50 border border-blue-200 text-blue-800">Estimated: {counts.estimation}</span>
              <span className="px-3 py-1 rounded bg-red-50 border border-red-200 text-red-800">Refused: {counts.refusal}</span>
            </div>
            <div className="bg-white border rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr className="border-b">
                    <th className="text-left py-2 px-3 text-gray-500">Code</th>
                    <th className="text-left py-2 px-3 text-gray-500">Description</th>
                    {SETUP_CATEGORIES.map(c => (
                      <th key={c.key} className="text-center py-2 px-3 text-gray-500">{c.label}</th>
                    ))}
                    <th className="text-center py-2 px-3 text-gray-500">None</th>
                  </tr>
                </thead>
                <tbody>
                  {infoByCodes.map(({ code, description }) => (
                    <tr key={code} className="border-b border-gray-100">
                      <td className="py-2 px-3 font-medium">{code}</td>
                      <td className="py-2 px-3 text-gray-700">{description}</td>
                      {[...SETUP_CATEGORIES.map(c => c.key), ''].map(cat => (
                        <td key={cat || 'none'} className="text-center py-2 px-3">
                          <input
                            type="radio"
                            name={`infoby-${code}`}
                            checked={(draftAssign[code] || '') === cat}
                            onChange={() => setDraftAssign(prev => ({ ...prev, [code]: cat }))}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {setupError && <p className="text-sm text-red-600 mt-3">{setupError}</p>}
            <div className="flex justify-end gap-2 mt-4">
              {isConfigured && (
                <button
                  onClick={() => setEditingSetup(false)}
                  className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
              )}
              <button
                onClick={saveSetup}
                disabled={savingSetup}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
              >
                <Save className="w-4 h-4" />
                {savingSetup ? 'Saving…' : 'Save Setup'}
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto p-6">
      <div className="flex items-start justify-between mb-6 gap-4 flex-wrap">
        <div>
          <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
            <Database className="w-5 h-5 text-blue-600" />
            Inspection Info
            <span className="text-sm font-normal text-gray-500">— {yearLabel}</span>
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            Year filter gates on <span className="font-medium">measure date</span> — a property measured in a prior year doesn't count toward this year's entry rate, even if a later listing exists.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-gray-700">Year:</label>
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-900 bg-white hover:border-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="all">All Years</option>
            {availableYears.map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          <button
            onClick={exportPDF}
            disabled={yearFilteredProperties.length === 0}
            className="px-3 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            title="Export this Inspection Info snapshot as PDF (state audit ready)"
          >
            <FileDown className="w-4 h-4" />
            Export PDF
          </button>
          <button
            onClick={exportExcel}
            disabled={statusParcels.length === 0}
            className="px-3 py-2 bg-green-600 text-white rounded-lg text-sm font-medium hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            title="Summary, by-year and parcel-level inspection status workbook"
          >
            <FileText className="w-4 h-4" />
            Export Excel
          </button>
          <button
            onClick={() => setEditingSetup(true)}
            className="px-3 py-2 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 flex items-center gap-2"
            title="Change which info-by codes count as entry, estimated or refused"
          >
            <Settings className="w-4 h-4" />
            Info-By Setup
          </button>
        </div>
      </div>

      {yearFilteredProperties.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-6 text-sm text-amber-800">
          No properties have a measure date in <span className="font-semibold">{yearLabel}</span>. Pick a different year to see metrics.
        </div>
      )}

      {/* Summary Cards - Improved Properties (entry rate only matters for improved) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        <div className="bg-white p-5 rounded-lg border-2 border-indigo-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Improved Properties</p>
              <p className="text-3xl font-bold text-indigo-600">{metrics.improvedTotal.toLocaleString()}</p>
            </div>
            <Home className="w-8 h-8 text-indigo-400" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-lg border-2 border-green-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Improved Entries</p>
              <p className="text-3xl font-bold text-green-600">{metrics.improvedInspected.toLocaleString()}</p>
            </div>
            <CheckCircle className="w-8 h-8 text-green-400" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-lg border-2 border-amber-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Improved No Entry</p>
              <p className="text-3xl font-bold text-amber-600">{metrics.improvedNotInspected.toLocaleString()}</p>
            </div>
            <AlertCircle className="w-8 h-8 text-amber-400" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-lg border-2 border-teal-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Improved Entry Rate</p>
              <p className="text-3xl font-bold text-teal-600">{metrics.improvedEntryRate}%</p>
            </div>
            <TrendingUp className="w-8 h-8 text-teal-400" />
          </div>
          <div className="mt-2 bg-gray-200 rounded-full h-2">
            <div
              className="bg-teal-500 h-2 rounded-full transition-all"
              style={{ width: `${Math.min(metrics.improvedEntryRate, 100)}%` }}
            />
          </div>
        </div>

        <div className="bg-white p-5 rounded-lg border-2 border-blue-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Avg Measured Date (2/3A)</p>
              <p className="text-2xl font-bold text-blue-600">
                {metrics.avgInspectionDate
                  ? metrics.avgInspectionDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                  : '\u2014'}
              </p>
            </div>
            <Calendar className="w-8 h-8 text-blue-400" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-lg border-2 border-purple-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Latest Interior Entry (2/3A)</p>
              <p className="text-2xl font-bold text-purple-600">
                {metrics.mostRecentInteriorEntry
                  ? metrics.mostRecentInteriorEntry.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                  : '\u2014'}
              </p>
            </div>
            <Home className="w-8 h-8 text-purple-400" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-lg border-2 border-rose-200 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-gray-500">Improved Interior Entries</p>
              <p className="text-3xl font-bold text-rose-600">
                {metrics.improvedInteriorEntries.toLocaleString()}
                <span className="text-base font-medium text-gray-400 ml-2">/ {metrics.improvedTotal.toLocaleString()}</span>
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {metrics.improvedInteriorRate}% interior entry rate
              </p>
            </div>
            <CheckCircle className="w-8 h-8 text-rose-400" />
          </div>
          <div className="mt-2 bg-gray-200 rounded-full h-2">
            <div
              className="bg-rose-500 h-2 rounded-full transition-all"
              style={{ width: `${Math.min(metrics.improvedInteriorRate, 100)}%` }}
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg border p-5 mb-8">
        <h3 className="text-sm font-semibold text-gray-700 mb-1 uppercase tracking-wide">
          Inspection Status — Improved, Building Class &gt; 10
        </h3>
        <p className="text-xs text-gray-500 mb-4">
          {statusSummary.total.toLocaleString()} parcels ({yearLabel}). Status comes from the info-by setup.
          {selectedYear !== 'all' && ' Not Inspected parcels have no measure date, so they only appear under All Years.'}
        </p>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
          {[
            { s: 'Interior', cls: 'border-green-200 text-green-700' },
            { s: 'Estimated', cls: 'border-blue-200 text-blue-700' },
            { s: 'Other', cls: 'border-gray-200 text-gray-700' },
            { s: 'Refused', cls: 'border-red-200 text-red-700' },
            { s: 'Not Inspected', cls: 'border-yellow-200 text-yellow-700' }
          ].map(({ s, cls }) => (
            <div key={s} className={`border-2 rounded-lg p-3 ${cls}`}>
              <p className="text-xs text-gray-500">{s}</p>
              <p className="text-2xl font-bold">{statusSummary.counts[s].toLocaleString()}</p>
              <p className="text-xs text-gray-500">{pct(statusSummary.counts[s], statusSummary.total)}</p>
            </div>
          ))}
        </div>
        <h4 className="text-xs font-semibold text-gray-600 mb-2 uppercase tracking-wide">By Inspection Year (measure date, all years)</h4>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left py-2 text-gray-500">Year</th>
              <th className="text-right py-2 text-gray-500">Parcels</th>
              {STATUS_ORDER.map(s => (
                <th key={s} className="text-right py-2 text-gray-500">{s}</th>
              ))}
              <th className="text-right py-2 text-gray-500">Interior %</th>
            </tr>
          </thead>
          <tbody>
            {statusByYear.map(r => (
              <tr key={r.year} className="border-b border-gray-100">
                <td className="py-2 font-medium">{r.year}</td>
                <td className="text-right py-2">{r.total.toLocaleString()}</td>
                {STATUS_ORDER.map(s => (
                  <td key={s} className={`text-right py-2 ${s === 'Refused' ? 'text-red-600' : ''}`}>{r[s].toLocaleString()}</td>
                ))}
                <td className="text-right py-2 font-medium">{pct(r.Interior, r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        {/* By VCS - Residential Only */}
        <div className="bg-white rounded-lg border p-5">
          <h3 className="text-sm font-semibold text-gray-700 mb-4 uppercase tracking-wide">
            Residential Inspections by VCS
          </h3>
          {sortedVCS.length === 0 ? (
            <p className="text-gray-400 text-sm">No residential properties found.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-2 text-gray-500">VCS Code</th>
                  <th className="text-right py-2 text-gray-500">Total</th>
                  <th className="text-right py-2 text-gray-500">Entry</th>
                  <th className="text-right py-2 text-gray-500">Rate</th>
                  <th className="text-right py-2 text-gray-500">Refusal</th>
                </tr>
              </thead>
              <tbody>
                {sortedVCS.map(([vcsCode, data]) => {
                  const entryRate = data.total > 0 ? (data.inspected / data.total) * 100 : 0;
                  return (
                    <tr key={vcsCode} className="border-b border-gray-100">
                      <td className="py-2 font-medium">{vcsCode}</td>
                      <td className="text-right py-2">{data.total.toLocaleString()}</td>
                      <td className="text-right py-2">{data.inspected.toLocaleString()}</td>
                      <td className="text-right py-2">
                        <span className={`font-medium ${
                          entryRate >= 90 ? 'text-green-600'
                          : entryRate >= 50 ? 'text-amber-600'
                          : 'text-red-600'
                        }`}>
                          {entryRate.toFixed(1)}%
                        </span>
                      </td>
                      <td className="text-right py-2 text-red-600">{data.refusals.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* By Class */}
        <div className="bg-white rounded-lg border p-5">
          <h3 className="text-sm font-semibold text-gray-700 mb-4 uppercase tracking-wide">
            Breakdown by Property Class
          </h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="text-left py-2 text-gray-500">Class</th>
                <th className="text-right py-2 text-gray-500">Total</th>
                <th className="text-right py-2 text-gray-500">Entries</th>
                <th className="text-right py-2 text-gray-500">Rate</th>
                <th className="text-right py-2 text-gray-500">Impr</th>
                <th className="text-right py-2 text-gray-500">Impr Rate</th>
              </tr>
            </thead>
            <tbody>
              {sortedClasses.map(([cls, data]) => {
                const classRate = data.total > 0 ? (data.inspected / data.total) * 100 : 0;
                const imprRate = data.improvedTotal > 0 ? (data.improvedInspected / data.improvedTotal) * 100 : 0;
                return (
                  <tr key={cls} className="border-b border-gray-100">
                    <td className="py-2 font-medium">{cls}</td>
                    <td className="text-right py-2">{data.total.toLocaleString()}</td>
                    <td className="text-right py-2">{data.inspected.toLocaleString()}</td>
                    <td className="text-right py-2">
                      <span className={`font-medium ${
                        classRate >= 90 ? 'text-green-600'
                        : classRate >= 50 ? 'text-amber-600'
                        : 'text-red-600'
                      }`}>
                        {classRate.toFixed(1)}%
                      </span>
                    </td>
                    <td className="text-right py-2 text-indigo-600">{data.improvedTotal.toLocaleString()}</td>
                    <td className="text-right py-2">
                      {data.improvedTotal > 0 ? (
                        <span className={`font-medium ${
                          imprRate >= 90 ? 'text-green-600'
                          : imprRate >= 50 ? 'text-amber-600'
                          : 'text-red-600'
                        }`}>
                          {imprRate.toFixed(1)}%
                        </span>
                      ) : (
                        <span className="text-gray-400">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Inspector Breakdown */}
        <div className="bg-white rounded-lg border p-5">
          <h3 className="text-sm font-semibold text-gray-700 mb-4 uppercase tracking-wide flex items-center gap-2">
            <Users className="w-4 h-4" />
            Inspector Breakdown
          </h3>
          {sortedInspectors.length === 0 ? (
            <p className="text-gray-400 text-sm">No inspections recorded yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-2 text-gray-500">Inspector</th>
                  <th className="text-right py-2 text-gray-500">Entries</th>
                  <th className="text-right py-2 text-gray-500">% of Total</th>
                </tr>
              </thead>
              <tbody>
                {sortedInspectors.map(([inspector, count]) => (
                  <tr key={inspector} className="border-b border-gray-100">
                    <td className="py-2 font-medium">{inspector}</td>
                    <td className="text-right py-2">{count.toLocaleString()}</td>
                    <td className="text-right py-2 text-gray-500">
                      {((count / metrics.inspected) * 100).toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Missing Inspections */}
      <div className="bg-white rounded-lg border p-5">
        <h3 className="text-sm font-semibold text-gray-700 mb-4 uppercase tracking-wide flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-500" />
          Missing Entries
          <span className="text-xs font-normal text-gray-400 ml-2">
            ({metrics.notInspected.toLocaleString()} total
            {metrics.missingInspections.length < metrics.notInspected ? `, showing first ${metrics.missingInspections.length}` : ''})
          </span>
        </h3>
        {metrics.missingInspections.length === 0 ? (
          <div className="text-center py-8 text-green-600">
            <CheckCircle className="w-10 h-10 mx-auto mb-2" />
            <p className="font-medium">All properties have entries!</p>
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b">
                  <th className="text-left py-2 text-gray-500">Block</th>
                  <th className="text-left py-2 text-gray-500">Lot</th>
                  <th className="text-left py-2 text-gray-500">Qual</th>
                  <th className="text-left py-2 text-gray-500">Class</th>
                  <th className="text-left py-2 text-gray-500">Location</th>
                  <th className="text-left py-2 text-gray-500">Owner</th>
                  <th className="text-center py-2 text-gray-500">Impr</th>
                  <th className="text-center py-2 text-gray-500">Ref</th>
                </tr>
              </thead>
              <tbody>
                {metrics.missingInspections.map((prop, i) => (
                  <tr key={i} className="border-b border-gray-50 hover:bg-gray-50">
                    <td className="py-1.5">{prop.block}</td>
                    <td className="py-1.5">{prop.lot}</td>
                    <td className="py-1.5">{prop.qualifier || '-'}</td>
                    <td className="py-1.5">{prop.class}</td>
                    <td className="py-1.5 text-gray-600">{prop.location}</td>
                    <td className="py-1.5 text-gray-600">{prop.owner}</td>
                    <td className="py-1.5 text-center">
                      {prop.isImproved ? (
                        <span className="inline-block w-2 h-2 rounded-full bg-indigo-500" title="Improved"></span>
                      ) : (
                        <span className="text-gray-300">-</span>
                      )}
                    </td>
                    <td className="py-1.5 text-center">
                      {prop.isRefusal ? (
                        <span className="inline-block px-2 py-0.5 rounded text-xs font-medium bg-red-100 text-red-700" title="Refusal">R</span>
                      ) : (
                        <span className="text-gray-300">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default InspectionInfo;
