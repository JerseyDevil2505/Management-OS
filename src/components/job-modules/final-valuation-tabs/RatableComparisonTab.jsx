import React, { useState, useEffect, useMemo } from 'react';
import { Calculator, Download, FileSpreadsheet, Save, Edit } from 'lucide-react';
import { supabase, getAssessmentYear } from '../../../lib/supabaseClient';
import * as XLSX from 'xlsx-js-style';

const RatableComparisonTab = ({ jobData, properties, onUpdateJobCache, updateJobDataDirect }) => {
  const [activeSubTab, setActiveSubTab] = useState('comparison');
  const [saveStatus, setSaveStatus] = useState(''); // 'saving' or 'saved'
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Local state for current year data (editable)
  const [localCurrentYear, setLocalCurrentYear] = useState({
    class_1_count: 0,
    class_1_total: 0,
    class_1_abatements: 0,
    class_2_count: 0,
    class_2_total: 0,
    class_2_abatements: 0,
    class_3a_count: 0,
    class_3a_total: 0,
    class_3b_count: 0,
    class_3b_total: 0,
    class_4_count: 0,
    class_4_total: 0,
    class_4_abatements: 0,
    class_6_count: 0,
    class_6_total: 0
  });

  // Local state for rate calculator data (editable)
  const [localRateCalc, setLocalRateCalc] = useState({
    budget: 0,
    currentRate: 0,
    bufferForLoss: 0
  });

  // State to store projected_6_override values per property
  const [projected6Overrides, setProjected6Overrides] = useState({});

  // Initialize local state from jobData
  useEffect(() => {
    if (jobData) {
      setLocalCurrentYear({
        class_1_count: jobData.current_class_1_count || 0,
        class_1_total: jobData.current_class_1_total || 0,
        class_1_abatements: jobData.current_class_1_abatements || 0,
        class_2_count: jobData.current_class_2_count || 0,
        class_2_total: jobData.current_class_2_total || 0,
        class_2_abatements: jobData.current_class_2_abatements || 0,
        class_3a_count: jobData.current_class_3a_count || 0,
        class_3a_total: jobData.current_class_3a_total || 0,
        class_3b_count: jobData.current_class_3b_count || 0,
        class_3b_total: jobData.current_class_3b_total || 0,
        class_4_count: jobData.current_class_4_count || 0,
        class_4_total: jobData.current_class_4_total || 0,
        class_4_abatements: jobData.current_class_4_abatements || 0,
        class_6_count: jobData.current_class_6_count || 0,
        class_6_total: jobData.current_class_6_total || 0
      });

      setLocalRateCalc({
        budget: jobData.rate_calc_budget || 0,
        currentRate: jobData.rate_calc_current_rate || 0,
        bufferForLoss: jobData.rate_calc_buffer_for_loss || 0
      });

      setHasUnsavedChanges(false);
    }
  }, [jobData?.id]); // Reset when job changes

  // Load projected_6_override values from final_valuation_data
  useEffect(() => {
    if (!jobData?.id) return;

    const loadOverrides = async () => {
      try {
        const { data, error } = await supabase
          .from('final_valuation_data')
          .select('property_composite_key, projected_6_override')
          .eq('job_id', jobData.id)
          .not('projected_6_override', 'is', null);

        if (error) throw error;

        // Convert array to map by property_composite_key
        const overridesMap = {};
        (data || []).forEach(item => {
          overridesMap[item.property_composite_key] = item.projected_6_override;
        });
        setProjected6Overrides(overridesMap);
      } catch (error) {
        console.error('Error loading projected_6_override values:', error);
      }
    };

    loadOverrides();
  }, [jobData?.id]);

  // Calculate years for ratable comparison
  const yearPriorToDueYear = useMemo(
    () => getAssessmentYear(jobData?.end_date),
    [jobData?.end_date]
  );

  // Calculate current year totals based on LOCAL state values
  const currentYearCalculatedTotals = useMemo(() => {
    const totalCount = localCurrentYear.class_1_count +
                       localCurrentYear.class_2_count +
                       localCurrentYear.class_3a_count +
                       localCurrentYear.class_3b_count +
                       localCurrentYear.class_4_count +
                       localCurrentYear.class_6_count;

    const totalAbatements = localCurrentYear.class_1_abatements +
                            localCurrentYear.class_2_abatements +
                            localCurrentYear.class_4_abatements;

    const totalTotal = localCurrentYear.class_1_total +
                       localCurrentYear.class_2_total +
                       localCurrentYear.class_3a_total +
                       localCurrentYear.class_3b_total +
                       localCurrentYear.class_4_total +
                       localCurrentYear.class_6_total -
                       totalAbatements;

    const class4Net = localCurrentYear.class_4_total - localCurrentYear.class_4_abatements;
    const commercialBasePct = totalTotal > 0
      ? (class4Net / totalTotal) * 100
      : 0;

    return { totalCount, totalTotal, totalAbatements, commercialBasePct };
  }, [localCurrentYear]);

  // Get previous projected values for delta tracking
  const previousProjected = useMemo(() => ({
    class_1_count: jobData?.previous_projected_class_1_count || 0,
    class_1_total: jobData?.previous_projected_class_1_total || 0,
    class_2_count: jobData?.previous_projected_class_2_count || 0,
    class_2_total: jobData?.previous_projected_class_2_total || 0,
    class_3a_count: jobData?.previous_projected_class_3a_count || 0,
    class_3a_total: jobData?.previous_projected_class_3a_total || 0,
    class_3b_count: jobData?.previous_projected_class_3b_count || 0,
    class_3b_total: jobData?.previous_projected_class_3b_total || 0,
    class_4_count: jobData?.previous_projected_class_4_count || 0,
    class_4_total: jobData?.previous_projected_class_4_total || 0,
    class_6_count: jobData?.previous_projected_class_6_count || 0,
    class_6_total: jobData?.previous_projected_class_6_total || 0,
    total_count: jobData?.previous_projected_total_count || 0,
    total_total: jobData?.previous_projected_total_total || 0
  }), [jobData]);

  // Get vendor type for consolidation logic
  const vendorType = jobData?.vendor_type || 'BRT';

  // Helper function to format delta display (historical comparison)
  const formatDelta = (currentValue, previousValue) => {
    if (!previousValue || previousValue === 0) return null;

    const delta = currentValue - previousValue;
    const percentChange = (delta / previousValue) * 100;

    if (delta === 0) return null;

    const deltaColor = delta > 0 ? 'text-green-600' : 'text-red-600';
    const sign = delta > 0 ? '+' : '';

    return (
      <div className={`text-[10px] ${deltaColor} font-normal mt-0.5`}>
        {sign}${Math.abs(delta).toLocaleString()} ({sign}{percentChange.toFixed(1)}%)
      </div>
    );
  };

  // Helper function to format percent change (current vs projected)
  const formatPercentChange = (projectedValue, currentValue) => {
    if (!currentValue || currentValue === 0) return '-';

    const percentChange = ((projectedValue - currentValue) / currentValue) * 100;

    if (percentChange === 0) return '0%';

    const deltaColor = percentChange > 0 ? 'text-green-600' : 'text-red-600';
    const sign = percentChange > 0 ? '+' : '';

    return (
      <span className={`text-sm ${deltaColor} font-semibold`}>
        {sign}{Math.round(percentChange)}%
      </span>
    );
  };

  // Formatting helpers
  const formatCount = (value) => {
    const num = parseFloat(value) || 0;
    return num.toLocaleString('en-US', { maximumFractionDigits: 0 });
  };

  const formatAvgAsmt = (value) => {
    const num = parseFloat(value) || 0;
    return '$' + num.toLocaleString('en-US', { maximumFractionDigits: 0 });
  };

  const formatBudget = (value) => {
    const num = parseFloat(value) || 0;
    return '$' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const formatTaxRate = (value) => {
    const num = parseFloat(value) || 0;
    return '$' + num.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  };

  // Consolidate properties by grouping additional cards
  const consolidateProperties = (allProperties) => {
    const grouped = {};

    allProperties.forEach(property => {
      const baseKey = `${property.property_block}-${property.property_lot}-${property.property_qualifier || 'NONE'}-${property.property_location || 'NONE'}`;

      if (!grouped[baseKey]) {
        grouped[baseKey] = {
          mainCard: null,
          additionalCards: [],
          maxCard: 1,
          totalCardSF: 0
        };
      }

      const card = property.property_addl_card;
      const isMainCard = vendorType === 'BRT'
        ? (!card || card === '1')
        : (!card || card.toUpperCase() === 'M');

      if (isMainCard) {
        grouped[baseKey].mainCard = property;
      } else {
        grouped[baseKey].additionalCards.push(property);
        grouped[baseKey].totalCardSF += property.asset_sfla || 0;
      }

      if (card) {
        const cardNum = vendorType === 'BRT'
          ? parseInt(card.match(/\d+/)?.[0] || '1')
          : (card.toUpperCase() === 'M' ? 1 : (card.charCodeAt(0) - 64));
        grouped[baseKey].maxCard = Math.max(grouped[baseKey].maxCard, cardNum);
      }
    });

    return Object.values(grouped).map(group => ({
      ...group.mainCard,
      _maxCard: group.maxCard,
      _totalCardSF: group.totalCardSF
    })).filter(p => p.property_composite_key);
  };

  // Calculate projected ratable base from CONSOLIDATED properties
  const projectedRatableBase = useMemo(() => {
    const summary = {
      '1': { count: 0, total: 0 },
      '2': { count: 0, total: 0 },
      '3A': { count: 0, total: 0 },
      '3B': { count: 0, total: 0 },
      '4ABC': { count: 0, total: 0 },
      '6ABC': { count: 0, total: 0, overrideCount: 0 }
    };

    const consolidated = consolidateProperties(properties);

    consolidated.forEach(property => {
      const isTaxable = property.property_facility !== 'EXEMPT';
      if (!isTaxable) return;

      const camaTotal = property.values_cama_total || 0;
      // Use property_m4_class (works for both BRT and Microsystems)
      const propertyClass = property.property_m4_class || property.property_cama_class || '';

      if (propertyClass === '1') {
        summary['1'].count++;
        summary['1'].total += camaTotal;
      } else if (propertyClass === '2') {
        summary['2'].count++;
        summary['2'].total += camaTotal;
      } else if (propertyClass === '3A') {
        summary['3A'].count++;
        summary['3A'].total += camaTotal;
      } else if (propertyClass === '3B') {
        summary['3B'].count++;
        summary['3B'].total += camaTotal;
      } else if (['4A', '4B', '4C'].includes(propertyClass)) {
        summary['4ABC'].count++;
        summary['4ABC'].total += camaTotal;
      } else if (['6A', '6B'].includes(propertyClass)) {
        // Check for manual override first
        const override = projected6Overrides[property.property_composite_key];

        let personalPropertyValue;
        if (override !== null && override !== undefined) {
          // Use the override value
          personalPropertyValue = parseFloat(override) || 0;
          summary['6ABC'].overrideCount++;
        } else {
          // Calculate using standard formula: land * (imp/100)
          const land = property.values_cama_land || 0;
          const imp = property.values_cama_improvement || 0;
          personalPropertyValue = land * (imp / 100);
        }

        summary['6ABC'].count++;
        summary['6ABC'].total += personalPropertyValue;
      }
    });

    const totalCount = Object.values(summary).reduce((sum, item) => sum + item.count, 0);
    const totalTotal = Object.values(summary).reduce((sum, item) => sum + item.total, 0);

    return { ...summary, totalCount, totalTotal };
  }, [properties, vendorType, projected6Overrides]);

  // Handle local state changes for current year
  const handleLocalCurrentYearChange = (field, value) => {
    const numValue = parseFloat(value.replace(/[,$]/g, '')) || 0;
    setLocalCurrentYear(prev => ({ ...prev, [field]: numValue }));
    setHasUnsavedChanges(true);
  };

  // Handle local state changes for rate calculator
  const handleLocalRateCalcChange = (field, value) => {
    const numValue = parseFloat(value.replace(/[,$]/g, '')) || 0;
    setLocalRateCalc(prev => ({ ...prev, [field]: numValue }));
    setHasUnsavedChanges(true);
  };

  // Save override value for a specific property
  const handleSaveOverride = async (propertyKey, overrideValue) => {
    try {
      const numValue = overrideValue !== null && overrideValue !== ''
        ? parseFloat(String(overrideValue).replace(/[,$]/g, ''))
        : null;

      const { error } = await supabase
        .from('final_valuation_data')
        .upsert({
          job_id: jobData.id,
          property_composite_key: propertyKey,
          projected_6_override: numValue,
          updated_at: new Date().toISOString()
        }, {
          onConflict: 'job_id,property_composite_key'
        });

      if (error) throw error;

      // Update local state
      setProjected6Overrides(prev => ({
        ...prev,
        [propertyKey]: numValue
      }));

      return true;
    } catch (error) {
      console.error('Error saving override:', error);
      alert('Error saving override: ' + error.message);
      return false;
    }
  };

  // Manual save function
  const handleManualSave = async () => {
    try {
      setSaveStatus('saving');

      const updateData = {
        current_class_1_count: localCurrentYear.class_1_count,
        current_class_1_total: localCurrentYear.class_1_total,
        current_class_1_abatements: localCurrentYear.class_1_abatements,
        current_class_2_count: localCurrentYear.class_2_count,
        current_class_2_total: localCurrentYear.class_2_total,
        current_class_2_abatements: localCurrentYear.class_2_abatements,
        current_class_3a_count: localCurrentYear.class_3a_count,
        current_class_3a_total: localCurrentYear.class_3a_total,
        current_class_3b_count: localCurrentYear.class_3b_count,
        current_class_3b_total: localCurrentYear.class_3b_total,
        current_class_4_count: localCurrentYear.class_4_count,
        current_class_4_total: localCurrentYear.class_4_total,
        current_class_4_abatements: localCurrentYear.class_4_abatements,
        current_class_6_count: localCurrentYear.class_6_count,
        current_class_6_total: localCurrentYear.class_6_total,
        rate_calc_budget: localRateCalc.budget,
        rate_calc_current_rate: localRateCalc.currentRate,
        rate_calc_buffer_for_loss: localRateCalc.bufferForLoss
      };

      const { error } = await supabase
        .from('jobs')
        .update(updateData)
        .eq('id', jobData.id);

      if (error) throw error;

      setSaveStatus('saved');
      setHasUnsavedChanges(false);
      setTimeout(() => setSaveStatus(''), 2000);

      // Update in-memory jobData so values persist on tab navigation
      if (updateJobDataDirect) {
        updateJobDataDirect(updateData);
      }
    } catch (error) {
      console.error('Error saving data:', error);
      setSaveStatus('');
      alert('Error saving data: ' + error.message);
    }
  };

  // Export all data to Excel
  const exportToExcel = () => {
    const workbook = XLSX.utils.book_new();

    const FONT = { name: 'Leelawadee', sz: 10 };
    const CURRENCY = '$#,##0;[Red]-$#,##0';
    const COUNT = '#,##0';
    const PCT = '0.00%';
    const thin = { style: 'thin', color: { rgb: '000000' } };
    const styles = {
      title: { font: { ...FONT, sz: 12, bold: true }, alignment: { horizontal: 'left', vertical: 'center' } },
      header: {
        font: { ...FONT, bold: true },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: { bottom: thin }
      },
      label: { font: { ...FONT, bold: true }, alignment: { horizontal: 'left', vertical: 'center' } },
      subLabel: { font: { ...FONT, italic: true }, alignment: { horizontal: 'left', vertical: 'center', indent: 1 } },
      value: { font: FONT, alignment: { horizontal: 'right', vertical: 'center' } },
      totalLabel: { font: { ...FONT, bold: true }, alignment: { horizontal: 'left', vertical: 'center' }, border: { top: thin } },
      totalValue: { font: { ...FONT, bold: true }, alignment: { horizontal: 'right', vertical: 'center' }, border: { top: thin } }
    };

    // Cells carry a cached value (v) so the sheet reads correctly before Excel recalculates.
    const put = (ws, ref, cell, style, numFmt) => {
      ws[ref] = { ...cell, s: numFmt ? { ...style, numFmt } : style };
    };
    const txt = (v) => ({ t: 's', v });
    const num = (v) => ({ t: 'n', v: Number(v) || 0 });
    const fx = (f, v) => ({ t: 'n', f, v: Number.isFinite(v) ? v : 0 });

    // ---------------- Sheet 1: Ratable Comparison ----------------
    const ws1 = {};
    const jobLabel = `${jobData?.job_name || 'Job'}${jobData?.ccdd_code ? ` (${jobData.ccdd_code})` : ''}`;
    put(ws1, 'A1', txt(`Ratable Base Comparison — ${jobLabel}`), styles.title);
    ['Class', 'Current Count', 'Current Net Taxable Value', 'Projected Count', 'Projected Net Taxable Value', '$ Change', '% Change']
      .forEach((h, i) => put(ws1, `${XLSX.utils.encode_col(i)}3`, txt(h), styles.header));

    const cur = localCurrentYear;
    const proj = projectedRatableBase;
    const rows = [
      { label: 'Class 1', cc: cur.class_1_count, cv: cur.class_1_total, pc: proj['1'].count, pv: proj['1'].total },
      { label: 'Abatements', sub: true, cv: -cur.class_1_abatements, pv: 0 },
      { spacer: true },
      { label: 'Class 2', cc: cur.class_2_count, cv: cur.class_2_total, pc: proj['2'].count, pv: proj['2'].total },
      { label: 'Abatements', sub: true, cv: -cur.class_2_abatements, pv: 0 },
      { label: 'Average Assessment', avgOf: -2 },
      { spacer: true },
      { label: "Class 3A's (NET)", cc: cur.class_3a_count, cv: cur.class_3a_total, pc: proj['3A'].count, pv: proj['3A'].total },
      { spacer: true },
      { label: "Class 3B's", cc: cur.class_3b_count, cv: cur.class_3b_total, pc: proj['3B'].count, pv: proj['3B'].total },
      { spacer: true },
      { label: 'Class 4A,B,C (NET)', cc: cur.class_4_count, cv: cur.class_4_total, pc: proj['4ABC'].count, pv: proj['4ABC'].total, class4: true },
      { label: 'Abatements', sub: true, cv: -cur.class_4_abatements, pv: 0, class4: true },
      { spacer: true },
      { label: '6A,B,C', cc: cur.class_6_count, cv: cur.class_6_total, pc: proj['6ABC'].count, pv: proj['6ABC'].total }
    ];

    const firstRow = 5;
    rows.forEach((r, i) => {
      if (r.spacer) return;
      const n = firstRow + i;
      if (r.avgOf) {
        const src = rows[i + r.avgOf];
        const s = n + r.avgOf;
        const curAvg = src.cc ? src.cv / src.cc : 0;
        const projAvg = src.pc ? src.pv / src.pc : 0;
        put(ws1, `A${n}`, txt(r.label), styles.subLabel);
        put(ws1, `C${n}`, fx(`IF(B${s}=0,0,C${s}/B${s})`, curAvg), styles.value, CURRENCY);
        put(ws1, `E${n}`, fx(`IF(D${s}=0,0,E${s}/D${s})`, projAvg), styles.value, CURRENCY);
        put(ws1, `F${n}`, fx(`E${n}-C${n}`, projAvg - curAvg), styles.value, CURRENCY);
        put(ws1, `G${n}`, fx(`IF(C${n}=0,0,F${n}/C${n})`, curAvg ? (projAvg - curAvg) / curAvg : 0), styles.value, PCT);
        return;
      }
      put(ws1, `A${n}`, txt(r.label), r.sub ? styles.subLabel : styles.label);
      if (!r.sub) {
        put(ws1, `B${n}`, num(r.cc), styles.value, COUNT);
        put(ws1, `D${n}`, num(r.pc), styles.value, COUNT);
      }
      put(ws1, `C${n}`, num(r.cv), styles.value, CURRENCY);
      put(ws1, `E${n}`, num(r.pv), styles.value, CURRENCY);
      if (!r.sub) {
        put(ws1, `F${n}`, fx(`E${n}-C${n}`, r.pv - r.cv), styles.value, CURRENCY);
        put(ws1, `G${n}`, fx(`IF(C${n}=0,0,F${n}/C${n})`, r.cv ? (r.pv - r.cv) / r.cv : 0), styles.value, PCT);
      }
    });
    const lastRow = firstRow + rows.length - 1;
    const totalRow = lastRow + 2;
    const commercialRow = totalRow + 2;
    const countCells = (col) => rows.map((r, i) => (r.sub || r.spacer || r.avgOf ? null : `${col}${firstRow + i}`)).filter(Boolean).join('+');
    const valueCells = (col) => rows.map((r, i) => (r.spacer || r.avgOf ? null : `${col}${firstRow + i}`)).filter(Boolean).join(',');
    const class4Rows = rows.map((r, i) => (r.class4 ? firstRow + i : null)).filter(Boolean);

    const curTotal = currentYearCalculatedTotals.totalTotal;
    const projTotal = proj.totalTotal;
    put(ws1, `A${totalRow}`, txt('Total Ratables'), styles.totalLabel);
    put(ws1, `B${totalRow}`, fx(countCells('B'), currentYearCalculatedTotals.totalCount), styles.totalValue, COUNT);
    put(ws1, `C${totalRow}`, fx(`SUM(${valueCells('C')})`, curTotal), styles.totalValue, CURRENCY);
    put(ws1, `D${totalRow}`, fx(countCells('D'), proj.totalCount), styles.totalValue, COUNT);
    put(ws1, `E${totalRow}`, fx(`SUM(${valueCells('E')})`, projTotal), styles.totalValue, CURRENCY);
    put(ws1, `F${totalRow}`, fx(`E${totalRow}-C${totalRow}`, projTotal - curTotal), styles.totalValue, CURRENCY);
    put(ws1, `G${totalRow}`, fx(`IF(C${totalRow}=0,0,F${totalRow}/C${totalRow})`, curTotal ? (projTotal - curTotal) / curTotal : 0), styles.totalValue, PCT);

    const class4Sum = (col) => class4Rows.map(r => `${col}${r}`).join('+');
    put(ws1, `A${commercialRow}`, txt('Commercial Base'), styles.label);
    put(ws1, `C${commercialRow}`, fx(`IF(C${totalRow}=0,0,(${class4Sum('C')})/C${totalRow})`, currentYearCalculatedTotals.commercialBasePct / 100), styles.value, PCT);
    put(ws1, `E${commercialRow}`, fx(`IF(E${totalRow}=0,0,(${class4Sum('E')})/E${totalRow})`, projTotal ? proj['4ABC'].total / projTotal : 0), styles.value, PCT);

    ws1['!ref'] = `A1:G${commercialRow}`;
    ws1['!cols'] = [{ wch: 22 }, { wch: 14 }, { wch: 20 }, { wch: 14 }, { wch: 20 }, { wch: 16 }, { wch: 11 }];
    ws1['!rows'] = [{ hpt: 20 }, {}, { hpt: 28 }];
    XLSX.utils.book_append_sheet(workbook, ws1, 'Ratable Comparison');

    // ---------------- Sheet 2: Rate Calculator ----------------
    // Class values link back to the comparison sheet so edits there flow through.
    const ws2 = {};
    const rc = "'Ratable Comparison'!";
    const projRef = (label) => `${rc}E${firstRow + rows.findIndex(r => r.label === label)}`;
    put(ws2, 'A1', txt(`Tax Rate Calculator — ${jobLabel}`), styles.title);
    put(ws2, 'A3', txt('Budget'), styles.label);
    put(ws2, 'C3', num(localRateCalc.budget), styles.value, '$#,##0.00');
    put(ws2, 'A5', txt('Current Rate'), styles.label);
    put(ws2, 'C5', num(localRateCalc.currentRate), styles.value, '0.000');

    put(ws2, 'A7', txt('Projected Ratables by Class'), styles.header);
    put(ws2, 'B7', txt(''), styles.header);
    put(ws2, 'C7', txt('Net Taxable Value'), styles.header);
    const classLines = [
      ["Class 1's", 'Class 1', proj['1'].total],
      ["Class 2's", 'Class 2', proj['2'].total],
      ["Class 3A's", "Class 3A's (NET)", proj['3A'].total],
      ["Class 3B's", "Class 3B's", proj['3B'].total],
      ['Class 4A,B,C', 'Class 4A,B,C (NET)', proj['4ABC'].total],
      ['6A,B,C', '6A,B,C', proj['6ABC'].total]
    ];
    classLines.forEach(([label, source, value], i) => {
      const n = 9 + i * 2;
      put(ws2, `A${n}`, txt(label), styles.label);
      put(ws2, `C${n}`, fx(projRef(source), value), styles.value, CURRENCY);
    });

    const bufferPct = (localRateCalc.bufferForLoss || 0) / 100;
    const bufferAmt = projTotal * bufferPct;
    const netRatables = projTotal - bufferAmt;
    put(ws2, 'A21', txt('Total Ratables'), styles.totalLabel);
    put(ws2, 'B21', txt(''), styles.totalValue);
    put(ws2, 'C21', fx(`${rc}E${totalRow}`, projTotal), styles.totalValue, CURRENCY);
    put(ws2, 'A23', txt('Buffer for Loss'), styles.label);
    put(ws2, 'B23', num(bufferPct), styles.value, PCT);
    put(ws2, 'C23', fx('C21*B23', bufferAmt), styles.value, CURRENCY);
    put(ws2, 'A25', txt('Net Ratables'), styles.totalLabel);
    put(ws2, 'B25', txt(''), styles.totalValue);
    put(ws2, 'C25', fx('C21-C23', netRatables), styles.totalValue, CURRENCY);
    put(ws2, 'A27', txt('Estimated Rate'), { ...styles.label, font: { ...FONT, sz: 12, bold: true } });
    put(ws2, 'C27', fx('IF(C25=0,0,C3/C25*100)', netRatables ? (localRateCalc.budget / netRatables) * 100 : 0),
      { ...styles.value, font: { ...FONT, sz: 12, bold: true } }, '0.000');

    ws2['!ref'] = 'A1:C27';
    ws2['!cols'] = [{ wch: 28 }, { wch: 10 }, { wch: 22 }];
    ws2['!rows'] = [{ hpt: 20 }];
    XLSX.utils.book_append_sheet(workbook, ws2, 'Rate Calculator');

    XLSX.writeFile(workbook, `Ratable_Analysis_${jobData.job_name}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const subTabs = [
    { id: 'comparison', label: 'Ratable Comparison', icon: FileSpreadsheet },
    { id: 'rate-calc', label: 'Rate Calculator', icon: Calculator },
    { id: 'class-6-overrides', label: 'Class 6 Overrides', icon: Edit }
  ];

  return (
    <div className="space-y-4">
      {/* Header with Export, Save, and Save Status */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Ratable Comparison & Rate Calculator</h2>
          <p className="text-sm text-gray-600 mt-1">
            Compare current vs projected ratables and calculate tax rates
          </p>
        </div>
        <div className="flex items-center gap-3">
          {saveStatus === 'saving' && (
            <span className="text-sm text-blue-600 flex items-center gap-2">
              <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
              Saving...
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className="text-sm text-green-600 flex items-center gap-2">
              <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
              Saved
            </span>
          )}
          <button
            onClick={exportToExcel}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            <Download className="w-4 h-4" />
            Export Analysis
          </button>
          <button
            onClick={handleManualSave}
            disabled={!hasUnsavedChanges}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg ${
              hasUnsavedChanges
                ? 'bg-green-600 text-white hover:bg-green-700'
                : 'bg-gray-300 text-gray-500 cursor-not-allowed'
            }`}
          >
            <Save className="w-4 h-4" />
            Save Changes
          </button>
        </div>
      </div>

      {/* Sub-Tab Navigation */}
      <div className="border-b border-gray-200">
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
      {activeSubTab === 'comparison' && (
        <div className="space-y-4">
          {/* Comparison Table */}
          <div className="bg-white rounded-lg border border-gray-300 overflow-hidden">
            <div className="grid grid-cols-2 gap-8 p-6">
              {/* Current Year Side */}
              <div>
                <h3 className="text-lg font-bold text-gray-900 mb-4">Current Ratable Base</h3>
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-xs font-semibold text-gray-700 pb-2 border-b">
                    <div></div>
                    <div className="text-right">Count</div>
                    <div className="text-right">Net Taxable Value</div>
                  </div>
                  
                  {/* Class 1 */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-3 gap-2 items-center">
                      <div className="text-sm font-medium py-1">Class 1</div>
                      <input
                        type="text"
                        value={formatCount(localCurrentYear.class_1_count)}
                        onChange={(e) => handleLocalCurrentYearChange('class_1_count', e.target.value)}
                        className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                      />
                      <input
                        type="text"
                        value={formatAvgAsmt(localCurrentYear.class_1_total)}
                        onChange={(e) => handleLocalCurrentYearChange('class_1_total', e.target.value)}
                        className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Abatements</div>
                      <div></div>
                      <input
                        type="text"
                        value={formatAvgAsmt(localCurrentYear.class_1_abatements)}
                        onChange={(e) => handleLocalCurrentYearChange('class_1_abatements', e.target.value)}
                        className="text-xs text-right px-2 py-0.5 border border-gray-300 rounded h-6 text-red-600"
                      />
                    </div>
                  </div>

                  {/* Class 2 */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-3 gap-2 items-center">
                      <div className="text-sm font-medium py-1">Class 2</div>
                      <input
                        type="text"
                        value={formatCount(localCurrentYear.class_2_count)}
                        onChange={(e) => handleLocalCurrentYearChange('class_2_count', e.target.value)}
                        className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                      />
                      <input
                        type="text"
                        value={formatAvgAsmt(localCurrentYear.class_2_total)}
                        onChange={(e) => handleLocalCurrentYearChange('class_2_total', e.target.value)}
                        className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Abatements</div>
                      <div></div>
                      <input
                        type="text"
                        value={formatAvgAsmt(localCurrentYear.class_2_abatements)}
                        onChange={(e) => handleLocalCurrentYearChange('class_2_abatements', e.target.value)}
                        className="text-xs text-right px-2 py-0.5 border border-gray-300 rounded h-6 text-red-600"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Average Assessment</div>
                      <div></div>
                      <div className="text-right px-2 py-1 h-6 flex items-center justify-end">
                        {formatAvgAsmt(localCurrentYear.class_2_count > 0 ? localCurrentYear.class_2_total / localCurrentYear.class_2_count : 0)}
                      </div>
                    </div>
                  </div>

                  {/* Class 3A's */}
                  <div className="grid grid-cols-3 gap-2 items-center">
                    <div className="text-sm font-medium py-1">Class 3A's (NET)</div>
                    <input
                      type="text"
                      value={formatCount(localCurrentYear.class_3a_count)}
                      onChange={(e) => handleLocalCurrentYearChange('class_3a_count', e.target.value)}
                      className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                    />
                    <input
                      type="text"
                      value={formatAvgAsmt(localCurrentYear.class_3a_total)}
                      onChange={(e) => handleLocalCurrentYearChange('class_3a_total', e.target.value)}
                      className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                    />
                  </div>

                  {/* Class 3B's */}
                  <div className="grid grid-cols-3 gap-2 items-center">
                    <div className="text-sm font-medium py-1">Class 3B's</div>
                    <input
                      type="text"
                      value={formatCount(localCurrentYear.class_3b_count)}
                      onChange={(e) => handleLocalCurrentYearChange('class_3b_count', e.target.value)}
                      className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                    />
                    <input
                      type="text"
                      value={formatAvgAsmt(localCurrentYear.class_3b_total)}
                      onChange={(e) => handleLocalCurrentYearChange('class_3b_total', e.target.value)}
                      className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                    />
                  </div>

                  {/* Class 4A,B,C */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-3 gap-2 items-center">
                      <div className="text-sm font-medium py-1">Class 4A,B,C (NET)</div>
                      <input
                        type="text"
                        value={formatCount(localCurrentYear.class_4_count)}
                        onChange={(e) => handleLocalCurrentYearChange('class_4_count', e.target.value)}
                        className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                      />
                      <input
                        type="text"
                        value={formatAvgAsmt(localCurrentYear.class_4_total)}
                        onChange={(e) => handleLocalCurrentYearChange('class_4_total', e.target.value)}
                        className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Abatements</div>
                      <div></div>
                      <input
                        type="text"
                        value={formatAvgAsmt(localCurrentYear.class_4_abatements)}
                        onChange={(e) => handleLocalCurrentYearChange('class_4_abatements', e.target.value)}
                        className="text-xs text-right px-2 py-0.5 border border-gray-300 rounded h-6 text-red-600"
                      />
                    </div>
                  </div>

                  {/* Class 6A,B,C */}
                  <div className="grid grid-cols-3 gap-2 items-center">
                    <div className="text-sm font-medium py-1">6A,B,C</div>
                    <input
                      type="text"
                      value={formatCount(localCurrentYear.class_6_count)}
                      onChange={(e) => handleLocalCurrentYearChange('class_6_count', e.target.value)}
                      className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                    />
                    <input
                      type="text"
                      value={formatAvgAsmt(localCurrentYear.class_6_total)}
                      onChange={(e) => handleLocalCurrentYearChange('class_6_total', e.target.value)}
                      className="text-sm text-right px-2 py-0.5 border border-gray-300 rounded h-7"
                    />
                  </div>

                  {/* Total - CALCULATED */}
                  <div className="grid grid-cols-3 gap-2 pt-3 border-t-2 border-gray-300 font-bold">
                    <div className="text-sm py-1">Total Ratables</div>
                    <div className="text-sm text-right px-2 py-1 bg-gray-100 rounded border border-gray-300">
                      {formatCount(currentYearCalculatedTotals.totalCount)}
                    </div>
                    <div className="text-base text-right px-2 py-1 bg-gray-100 rounded border border-gray-300">
                      {formatAvgAsmt(currentYearCalculatedTotals.totalTotal)}
                    </div>
                  </div>

                  {/* Commercial Base - CALCULATED */}
                  <div className="grid grid-cols-3 gap-2 pt-2 mt-2 border-t border-gray-200">
                    <div className="text-sm font-medium py-1">Commercial Base</div>
                    <div></div>
                    <div className="text-sm text-right px-2 py-1 bg-gray-100 rounded border border-gray-300">
                      {currentYearCalculatedTotals.commercialBasePct.toFixed(2)}%
                    </div>
                  </div>
                </div>
              </div>

              {/* Projected Year Side */}
              <div>
                <h3 className="text-lg font-bold text-gray-900 mb-4">Projected Ratable Base</h3>
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2 text-xs font-semibold text-gray-700 pb-2 border-b">
                    <div></div>
                    <div className="text-right">Count</div>
                    <div className="text-right">Net Taxable Value</div>
                    <div className="text-right">Delta (%)</div>
                  </div>
                  
                  {/* Class 1 */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-4 gap-2 items-center">
                      <div className="text-sm font-medium py-1">Class 1</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">{formatCount(projectedRatableBase['1'].count)}</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex flex-col items-end justify-center">
                        <div>{formatAvgAsmt(projectedRatableBase['1'].total)}</div>
                      </div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">
                        {formatPercentChange(projectedRatableBase['1'].total, localCurrentYear.class_1_total)}
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Abatements</div>
                      <div className="text-right px-2 py-1 h-6 flex items-center justify-end">0</div>
                      <div></div>
                      <div></div>
                    </div>
                  </div>

                  {/* Class 2 */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-4 gap-2 items-center">
                      <div className="text-sm font-medium py-1">Class 2</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">{formatCount(projectedRatableBase['2'].count)}</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex flex-col items-end justify-center">
                        <div>{formatAvgAsmt(projectedRatableBase['2'].total)}</div>
                      </div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">
                        {formatPercentChange(projectedRatableBase['2'].total, localCurrentYear.class_2_total)}
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Abatements</div>
                      <div className="text-right px-2 py-1 h-6 flex items-center justify-end">0</div>
                      <div></div>
                      <div></div>
                    </div>
                    <div className="grid grid-cols-4 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Average Assessment</div>
                      <div></div>
                      <div className="text-right px-2 py-1 h-6 flex items-center justify-end">
                        {formatAvgAsmt(projectedRatableBase['2'].count > 0 ? projectedRatableBase['2'].total / projectedRatableBase['2'].count : 0)}
                      </div>
                      <div className="text-right px-2 py-1 h-6 flex items-center justify-end">
                        {formatPercentChange(
                          projectedRatableBase['2'].count > 0 ? projectedRatableBase['2'].total / projectedRatableBase['2'].count : 0,
                          localCurrentYear.class_2_count > 0 ? localCurrentYear.class_2_total / localCurrentYear.class_2_count : 0
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Class 3A's */}
                  <div className="grid grid-cols-4 gap-2 items-center">
                    <div className="text-sm font-medium py-1">Class 3A's (NET)</div>
                    <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">{formatCount(projectedRatableBase['3A'].count)}</div>
                    <div className="text-sm text-right px-2 py-1 h-7 flex flex-col items-end justify-center">
                      <div>{formatAvgAsmt(projectedRatableBase['3A'].total)}</div>
                    </div>
                    <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">
                      {formatPercentChange(projectedRatableBase['3A'].total, localCurrentYear.class_3a_total)}
                    </div>
                  </div>

                  {/* Class 3B's */}
                  <div className="grid grid-cols-4 gap-2 items-center">
                    <div className="text-sm font-medium py-1">Class 3B's</div>
                    <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">{formatCount(projectedRatableBase['3B'].count)}</div>
                    <div className="text-sm text-right px-2 py-1 h-7 flex flex-col items-end justify-center">
                      <div>{formatAvgAsmt(projectedRatableBase['3B'].total)}</div>
                    </div>
                    <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">
                      {formatPercentChange(projectedRatableBase['3B'].total, localCurrentYear.class_3b_total)}
                    </div>
                  </div>

                  {/* Class 4A,B,C */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-4 gap-2 items-center">
                      <div className="text-sm font-medium py-1">Class 4A,B,C (NET)</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">{formatCount(projectedRatableBase['4ABC'].count)}</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex flex-col items-end justify-center">
                        <div>{formatAvgAsmt(projectedRatableBase['4ABC'].total)}</div>
                      </div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">
                        {formatPercentChange(projectedRatableBase['4ABC'].total, localCurrentYear.class_4_total)}
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-2 items-center text-xs text-gray-600 pl-4">
                      <div className="py-1">Abatements</div>
                      <div className="text-right px-2 py-1 h-6 flex items-center justify-end">0</div>
                      <div></div>
                      <div></div>
                    </div>
                  </div>

                  {/* Class 6A,B,C */}
                  <div className="space-y-1">
                    <div className="grid grid-cols-4 gap-2 items-center">
                      <div className="text-sm font-medium py-1">6A,B,C</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">{formatCount(projectedRatableBase['6ABC'].count)}</div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex flex-col items-end justify-center">
                        <div>{formatAvgAsmt(projectedRatableBase['6ABC'].total)}</div>
                      </div>
                      <div className="text-sm text-right px-2 py-1 h-7 flex items-center justify-end">
                        {formatPercentChange(projectedRatableBase['6ABC'].total, localCurrentYear.class_6_total)}
                      </div>
                    </div>
                    {projectedRatableBase['6ABC'].overrideCount > 0 && (
                      <div className="text-xs text-purple-600 pl-4 italic">
                        ⓘ {projectedRatableBase['6ABC'].overrideCount} {projectedRatableBase['6ABC'].overrideCount === 1 ? 'property has' : 'properties have'} manual overrides
                      </div>
                    )}
                  </div>

                  {/* Total */}
                  <div className="grid grid-cols-4 gap-2 pt-3 border-t-2 border-gray-300 font-bold">
                    <div className="text-sm py-1">Total Ratables</div>
                    <div className="text-sm text-right px-2 py-1">{formatCount(projectedRatableBase.totalCount)}</div>
                    <div className="text-base text-right px-2 py-1">
                      <div className="flex flex-col items-end">
                        <div>{formatAvgAsmt(projectedRatableBase.totalTotal)}</div>
                      </div>
                    </div>
                    <div className="text-base text-right px-2 py-1 flex items-center justify-end">
                      {formatPercentChange(projectedRatableBase.totalTotal, currentYearCalculatedTotals.totalTotal)}
                    </div>
                  </div>

                  {/* Commercial Base - Calculate */}
                  <div className="grid grid-cols-4 gap-2 pt-2 mt-2 border-t border-gray-200">
                    <div className="text-sm font-medium py-1">Commercial Base</div>
                    <div></div>
                    <div className="text-sm text-right px-2 py-1">
                      {projectedRatableBase.totalTotal > 0
                        ? ((projectedRatableBase['4ABC'].total / projectedRatableBase.totalTotal) * 100).toFixed(2)
                        : 0}%
                    </div>
                    <div></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'rate-calc' && (
        <div className="space-y-4">
          {/* Rate Calculator */}
          <div className="bg-white rounded-lg border border-gray-300 p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-6">Tax Rate Calculator</h3>

            {/* Budget and Current Rate Inputs */}
            <div className="grid grid-cols-2 gap-6 mb-8">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">BUDGET</label>
                <input
                  type="number"
                  step="0.01"
                  value={localRateCalc.budget}
                  onChange={(e) => handleLocalRateCalcChange('budget', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg text-lg font-bold [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  placeholder="Enter budget"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">CURRENT RATE</label>
                <input
                  type="number"
                  step="0.001"
                  value={localRateCalc.currentRate}
                  onChange={(e) => handleLocalRateCalcChange('currentRate', e.target.value)}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg text-lg font-bold [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  placeholder="Enter current rate"
                />
              </div>
            </div>

            {/* Class Breakdown */}
            <div className="space-y-4">
              <h4 className="text-sm font-semibold text-gray-700">Projected Ratables by Class</h4>

              <div className="grid grid-cols-2 gap-4 text-sm">
                <div className="font-medium text-gray-700">Class 1's</div>
                <div className="text-right font-semibold">{formatAvgAsmt(projectedRatableBase['1'].total)}</div>

                <div className="font-medium text-gray-700">Class 2's</div>
                <div className="text-right font-semibold">{formatAvgAsmt(projectedRatableBase['2'].total)}</div>

                <div className="font-medium text-gray-700">Class 3A's</div>
                <div className="text-right font-semibold">{formatAvgAsmt(projectedRatableBase['3A'].total)}</div>

                <div className="font-medium text-gray-700">Class 3B's</div>
                <div className="text-right font-semibold">{formatAvgAsmt(projectedRatableBase['3B'].total)}</div>

                <div className="font-medium text-gray-700">Class 4A,B,C</div>
                <div className="text-right font-semibold">{formatAvgAsmt(projectedRatableBase['4ABC'].total)}</div>

                <div className="font-medium text-gray-700">6A,B,C</div>
                <div className="text-right font-semibold">{formatAvgAsmt(projectedRatableBase['6ABC'].total)}</div>
              </div>

              {/* Totals */}
              <div className="pt-4 mt-4 border-t-2 border-gray-300">
                <div className="grid grid-cols-2 gap-4 text-base font-bold">
                  <div>Total Ratables</div>
                  <div className="text-right">{formatAvgAsmt(projectedRatableBase.totalTotal)}</div>
                </div>

                <div className="grid grid-cols-2 gap-4 mt-3">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">Buffer for Loss</span>
                    <input
                      type="number"
                      step="0.01"
                      value={localRateCalc.bufferForLoss}
                      onChange={(e) => handleLocalRateCalcChange('bufferForLoss', e.target.value)}
                      className="w-20 px-2 py-1 border border-gray-300 rounded text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      placeholder="0.00"
                    />
                    <span className="text-sm">%</span>
                  </div>
                  <div className="text-right text-sm">
                    {formatAvgAsmt((projectedRatableBase.totalTotal * localRateCalc.bufferForLoss) / 100)}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 mt-3 text-base font-bold">
                  <div>Net Ratables</div>
                  <div className="text-right">
                    {formatAvgAsmt(projectedRatableBase.totalTotal * (1 - localRateCalc.bufferForLoss / 100))}
                  </div>
                </div>
              </div>

              {/* Estimated Rate */}
              <div className="pt-4 mt-4 border-t-4 border-blue-600 bg-blue-50 p-4 rounded-lg">
                <div className="grid grid-cols-2 gap-4">
                  <div className="text-lg font-bold text-blue-900">Estimated Rate</div>
                  <div className="text-right text-2xl font-bold text-blue-600">
                    {formatTaxRate((localRateCalc.budget / (projectedRatableBase.totalTotal * (1 - localRateCalc.bufferForLoss / 100))) * 100)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'class-6-overrides' && (
        <div className="space-y-4">
          {/* Summary Card */}
          <div className="bg-gradient-to-r from-purple-50 to-pink-50 border border-purple-200 rounded-lg p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-2">Class 6 Personal Property Overrides</h3>
            <p className="text-sm text-gray-600 mb-4">
              Manually override projected values for Class 6A/6B/6C personal property.
              By default, values are calculated as: <span className="font-mono font-semibold">Land × (Improvement ÷ 100)</span>
            </p>
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-white rounded-lg p-4 border border-gray-300">
                <div className="text-sm text-gray-600">Total Class 6 Properties</div>
                <div className="text-2xl font-bold text-purple-600">{projectedRatableBase['6ABC'].count}</div>
              </div>
              <div className="bg-white rounded-lg p-4 border border-gray-300">
                <div className="text-sm text-gray-600">Properties with Overrides</div>
                <div className="text-2xl font-bold text-pink-600">{projectedRatableBase['6ABC'].overrideCount || 0}</div>
              </div>
              <div className="bg-white rounded-lg p-4 border border-gray-300">
                <div className="text-sm text-gray-600">Total Projected Value</div>
                <div className="text-2xl font-bold text-blue-600">{formatAvgAsmt(projectedRatableBase['6ABC'].total)}</div>
              </div>
            </div>
          </div>

          {/* Class 6 Properties Table */}
          <div className="bg-white rounded-lg border border-gray-300 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-gray-700">Block</th>
                    <th className="px-4 py-3 text-left font-semibold text-gray-700">Lot</th>
                    <th className="px-4 py-3 text-left font-semibold text-gray-700">Qualifier</th>
                    <th className="px-4 py-3 text-left font-semibold text-gray-700">Location</th>
                    <th className="px-4 py-3 text-left font-semibold text-gray-700">Class</th>
                    <th className="px-4 py-3 text-right font-semibold text-gray-700">CAMA Land</th>
                    <th className="px-4 py-3 text-right font-semibold text-gray-700">CAMA Imp (%)</th>
                    <th className="px-4 py-3 text-right font-semibold text-gray-700 bg-blue-50">Calculated Value</th>
                    <th className="px-4 py-3 text-right font-semibold text-gray-700 bg-purple-50">Override Value</th>
                    <th className="px-4 py-3 text-right font-semibold text-gray-700 bg-green-50">Final Value</th>
                    <th className="px-4 py-3 text-center font-semibold text-gray-700">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {properties
                    .filter(p => ['6A', '6B'].includes(p.property_m4_class || p.property_cama_class) && p.property_facility !== 'EXEMPT')
                    .map((property) => {
                      const land = property.values_cama_land || 0;
                      const imp = property.values_cama_improvement || 0;
                      const calculatedValue = land * (imp / 100);
                      const override = projected6Overrides[property.property_composite_key];
                      const finalValue = override !== null && override !== undefined ? override : calculatedValue;
                      const hasOverride = override !== null && override !== undefined;

                      return (
                        <tr key={property.property_composite_key} className={hasOverride ? 'bg-purple-50' : 'hover:bg-gray-50'}>
                          <td className="px-4 py-3 text-gray-900">{property.property_block}</td>
                          <td className="px-4 py-3 text-gray-900">{property.property_lot}</td>
                          <td className="px-4 py-3 text-gray-600">{property.property_qualifier || '-'}</td>
                          <td className="px-4 py-3 text-gray-600 max-w-xs truncate">{property.property_location || '-'}</td>
                          <td className="px-4 py-3 font-semibold text-purple-700">{property.property_cama_class}</td>
                          <td className="px-4 py-3 text-right text-gray-900">{formatAvgAsmt(land)}</td>
                          <td className="px-4 py-3 text-right text-gray-900">{imp.toFixed(2)}</td>
                          <td className="px-4 py-3 text-right font-semibold text-blue-600 bg-blue-50">
                            {formatAvgAsmt(calculatedValue)}
                          </td>
                          <td className="px-4 py-3 text-right bg-purple-50">
                            <input
                              type="text"
                              defaultValue={override !== null && override !== undefined ? formatAvgAsmt(override).replace('$', '') : ''}
                              placeholder="Optional override"
                              className="w-full px-2 py-1 border border-purple-300 rounded text-right text-sm"
                              onBlur={(e) => {
                                const value = e.target.value.trim();
                                if (value === '') {
                                  handleSaveOverride(property.property_composite_key, null);
                                } else {
                                  const numValue = parseFloat(value.replace(/[,$]/g, ''));
                                  if (!isNaN(numValue)) {
                                    handleSaveOverride(property.property_composite_key, numValue);
                                  }
                                }
                              }}
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-green-700 bg-green-50">
                            {formatAvgAsmt(finalValue)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            {hasOverride && (
                              <button
                                onClick={() => handleSaveOverride(property.property_composite_key, null)}
                                className="text-red-600 hover:text-red-800 text-xs font-semibold"
                                title="Clear override"
                              >
                                Clear
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RatableComparisonTab;
