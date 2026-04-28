/**
 * INTEGRATED DEADLOCK VISUALIZER
 * 
 * This enhanced visualizer fetches real deadlock data from:
 * 1. Ticketing OS (TOS) - Seat booking deadlocks (via /api/deadlock-graph)
 * 2. Banking API - Transaction deadlocks (via :9000/api/deadlock-graph)
 * 
 * It displays unified deadlock visualization for both systems.
 */

// ============================================
// CONFIGURATION
// ============================================
const CONFIG = {
    TOS_API: "http://127.0.0.1:8000/api",
    BANKING_API: "http://127.0.0.1:9000/api",
    POLLING_INTERVAL: 1500, // ms
};

// ============================================
// DATA STRUCTURES
// ============================================
let graphData = {
    tosData: null,
    bankingData: null,
    mergedProcesses: [],
    mergedResources: [],
    mergedEdges: [],
};

let systemStatus = {
    tosDeadlock: false,
    bankingDeadlock: false,
    tosMessage: "Fetching...",
    bankingMessage: "Fetching...",
};

let isShowingSimulation = false; // Flag to prevent auto-fetch during simulation

const SVG_NS = "http://www.w3.org/2000/svg";
const GRAPH_CONFIG = {
    processRadius: 25,
    resourceSize: 40,
    graphWidth: 800,
    graphHeight: 400,
    padding: 60
};

// ============================================
// INITIALIZATION
// ============================================
document.addEventListener('DOMContentLoaded', function() {
    initializeUI();
    startPolling();
    logMessage('info', 'Integrated Deadlock Visualizer started!');
    logMessage('info', 'Monitoring TOS (:8000) and Banking API (:9000)');
});

function initializeUI() {
    addSVGMarkers();
    startAutoRefresh();
}

function addSVGMarkers() {
    const svg = document.getElementById('deadlock-graph');
    const defs = document.createElementNS(SVG_NS, 'defs');
    
    // Request arrow (purple)
    const requestMarker = document.createElementNS(SVG_NS, 'marker');
    requestMarker.setAttribute('id', 'requestMarker');
    requestMarker.setAttribute('viewBox', '0 0 10 10');
    requestMarker.setAttribute('refX', '10');
    requestMarker.setAttribute('refY', '5');
    requestMarker.setAttribute('markerWidth', '6');
    requestMarker.setAttribute('markerHeight', '6');
    requestMarker.setAttribute('orient', 'auto-start-reverse');
    
    const requestPath = document.createElementNS(SVG_NS, 'path');
    requestPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 Z');
    requestPath.setAttribute('fill', '#9b59b6');
    requestMarker.appendChild(requestPath);
    defs.appendChild(requestMarker);
    
    // Allocation arrow (green)
    const allocationMarker = document.createElementNS(SVG_NS, 'marker');
    allocationMarker.setAttribute('id', 'allocationMarker');
    allocationMarker.setAttribute('viewBox', '0 0 10 10');
    allocationMarker.setAttribute('refX', '10');
    allocationMarker.setAttribute('refY', '5');
    allocationMarker.setAttribute('markerWidth', '6');
    allocationMarker.setAttribute('markerHeight', '6');
    allocationMarker.setAttribute('orient', 'auto-start-reverse');
    
    const allocationPath = document.createElementNS(SVG_NS, 'path');
    allocationPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 Z');
    allocationPath.setAttribute('fill', '#27ae60');
    allocationMarker.appendChild(allocationPath);
    defs.appendChild(allocationMarker);
    
    // Cycle marker (red)
    const cycleMarker = document.createElementNS(SVG_NS, 'marker');
    cycleMarker.setAttribute('id', 'cycleMarker');
    cycleMarker.setAttribute('viewBox', '0 0 10 10');
    cycleMarker.setAttribute('refX', '10');
    cycleMarker.setAttribute('refY', '5');
    cycleMarker.setAttribute('markerWidth', '6');
    cycleMarker.setAttribute('markerHeight', '6');
    cycleMarker.setAttribute('orient', 'auto-start-reverse');
    
    const cyclePath = document.createElementNS(SVG_NS, 'path');
    cyclePath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 Z');
    cyclePath.setAttribute('fill', '#e74c3c');
    cycleMarker.appendChild(cyclePath);
    defs.appendChild(cycleMarker);
    
    svg.appendChild(defs);
}

// ============================================
// FETCH REAL DEADLOCK DATA
// ============================================
async function fetchDeadlockData() {
    // Skip fetching if we're showing a simulation
    if (isShowingSimulation) {
        return;
    }
    
    try {
        // Fetch TOS deadlock data
        const tosResponse = await fetch(`${CONFIG.TOS_API}/deadlock-graph`);
        graphData.tosData = tosResponse.ok ? await tosResponse.json() : null;
        systemStatus.tosDeadlock = graphData.tosData?.deadlock_detected || false;
        systemStatus.tosMessage = graphData.tosData?.deadlock_cycle?.length > 0 
            ? `TOS: Cycle detected: ${graphData.tosData.deadlock_cycle.join(' → ')}`
            : "TOS: No deadlock detected";
    } catch (e) {
        logMessage('error', `Failed to fetch TOS deadlock data: ${e.message}`);
        graphData.tosData = null;
        systemStatus.tosMessage = "TOS: Connection failed";
    }

    try {
        // Fetch Banking API deadlock data (with CORS)
        const bankingResponse = await fetch(`${CONFIG.BANKING_API}/deadlock-graph`);
        graphData.bankingData = bankingResponse.ok ? await bankingResponse.json() : null;
        systemStatus.bankingDeadlock = graphData.bankingData?.deadlock_detected || false;
        systemStatus.bankingMessage = graphData.bankingData?.deadlock_cycle?.length > 0
            ? `Banking: Cycle detected: ${graphData.bankingData.deadlock_cycle.join(' → ')}`
            : "Banking: No deadlock detected";
    } catch (e) {
        logMessage('warn', `Banking API unreachable (port 9000): ${e.message}`);
        graphData.bankingData = null;
        systemStatus.bankingMessage = "Banking: Not connected";
    }

    // Merge and render
    mergeGraphData();
    updateSystemStatus();
    renderGraph();
}

function mergeGraphData() {
    graphData.mergedProcesses = [];
    graphData.mergedResources = [];
    graphData.mergedEdges = [];

    // Add TOS data (left side)
    if (graphData.tosData) {
        graphData.tosData.processes?.forEach(p => {
            graphData.mergedProcesses.push({
                ...p,
                position: 'left'
            });
        });
        graphData.tosData.resources?.forEach(r => {
            graphData.mergedResources.push({
                ...r,
                position: 'left'
            });
        });
        graphData.tosData.edges?.forEach(e => {
            graphData.mergedEdges.push(e);
        });
    }

    // Add Banking data (right side)
    if (graphData.bankingData) {
        graphData.bankingData.processes?.forEach(p => {
            graphData.mergedProcesses.push({
                ...p,
                position: 'right'
            });
        });
        graphData.bankingData.resources?.forEach(r => {
            graphData.mergedResources.push({
                ...r,
                position: 'right'
            });
        });
        graphData.bankingData.edges?.forEach(e => {
            graphData.mergedEdges.push(e);
        });
    }

    calculatePositions();
}

function calculatePositions() {
    const container = document.getElementById('graph-container');
    const containerWidth = container.clientWidth;
    const containerHeight = 400;

    // Split into left (TOS real) and right (Simulated) sections
    const leftWidth = containerWidth / 2;
    const rightWidth = containerWidth / 2;

    // Position LEFT side nodes (real TOS data)
    const leftProcesses = graphData.mergedProcesses.filter(p => p.position === 'left');
    const leftResources = graphData.mergedResources.filter(r => r.position === 'left');

    if (leftProcesses.length > 0 || leftResources.length > 0) {
        const leftProcessCount = Math.max(leftProcesses.length, 1);
        const leftResourceCount = Math.max(leftResources.length, 1);
        const leftCenterX = leftWidth / 2;
        const leftCenterY = containerHeight / 2;

        leftProcesses.forEach((p, i) => {
            const angle = (Math.PI * 2 * i) / leftProcessCount - Math.PI / 2;
            p.x = leftCenterX - 60 + Math.cos(angle) * 100;
            p.y = leftCenterY + Math.sin(angle) * 80;
        });

        leftResources.forEach((r, i) => {
            const angle = (Math.PI * 2 * i) / leftResourceCount - Math.PI / 2;
            r.x = leftCenterX + 60 + Math.cos(angle) * 100;
            r.y = leftCenterY + Math.sin(angle) * 80;
        });
    }

    // Position RIGHT side nodes (simulated deadlock)
    const rightProcesses = graphData.mergedProcesses.filter(p => p.position === 'right' || p.system === 'simulated');
    const rightResources = graphData.mergedResources.filter(r => r.position === 'right' || r.system === 'simulated');

    if (rightProcesses.length > 0 || rightResources.length > 0) {
        const rightProcessCount = Math.max(rightProcesses.length, 1);
        const rightResourceCount = Math.max(rightResources.length, 1);
        const rightCenterX = leftWidth + rightWidth / 2;
        const rightCenterY = containerHeight / 2;

        rightProcesses.forEach((p, i) => {
            const angle = (Math.PI * 2 * i) / rightProcessCount - Math.PI / 2;
            p.x = rightCenterX - 100 + Math.cos(angle) * 110;
            p.y = rightCenterY + Math.sin(angle) * 110;
        });

        rightResources.forEach((r, i) => {
            const angle = (Math.PI * 2 * i) / rightResourceCount - Math.PI / 2 + Math.PI / 6;
            r.x = rightCenterX + 100 + Math.cos(angle) * 110;
            r.y = rightCenterY + Math.sin(angle) * 110;
        });
    }
}

// ============================================
// RENDERING
// ============================================
function renderGraph() {
    const svg = document.getElementById('deadlock-graph');
    
    // Clear ALL previous elements except defs
    const defs = svg.querySelector('defs');
    svg.innerHTML = ''; // Clear everything
    if (defs) {
        svg.appendChild(defs); // Re-add defs
    }

    // If no data, show empty state
    if (graphData.mergedProcesses.length === 0 && graphData.mergedResources.length === 0) {
        const emptyText = document.createElementNS(SVG_NS, 'text');
        emptyText.setAttribute('x', '50%');
        emptyText.setAttribute('y', '50%');
        emptyText.setAttribute('text-anchor', 'middle');
        emptyText.setAttribute('font-size', '16');
        emptyText.setAttribute('fill', '#999');
        emptyText.textContent = 'No deadlock data - Click "Simulate Deadlock" to begin';
        svg.appendChild(emptyText);
        return;
    }

    // Draw edges first (so they appear behind nodes)
    graphData.mergedEdges.forEach(edge => {
        const fromNode = findNode(edge.from);
        const toNode = findNode(edge.to);

        if (!fromNode || !toNode) return;

        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', fromNode.x);
        line.setAttribute('y1', fromNode.y);
        line.setAttribute('x2', toNode.x);
        line.setAttribute('y2', toNode.y);
        line.setAttribute('stroke', edge.type === 'request' ? '#9b59b6' : '#27ae60');
        line.setAttribute('stroke-width', '2');
        line.setAttribute('marker-end', edge.type === 'request' ? 'url(#requestMarker)' : 'url(#allocationMarker)');
        line.setAttribute('class', 'edge');
        
        if (edge.type === 'request') {
            line.style.strokeDasharray = "5,5";
        }

        svg.appendChild(line);
    });

    // Draw processes
    graphData.mergedProcesses.forEach(p => {
        const circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('cx', p.x);
        circle.setAttribute('cy', p.y);
        circle.setAttribute('r', GRAPH_CONFIG.processRadius);
        circle.setAttribute('fill', p.in_cycle ? '#e74c3c' : '#3498db');
        circle.setAttribute('stroke', '#34495e');
        circle.setAttribute('stroke-width', '2');
        circle.setAttribute('class', 'process-node');

        circle.addEventListener('mouseover', function() {
            circle.setAttribute('stroke-width', '3');
            circle.setAttribute('filter', 'url(#shadow)');
        });
        circle.addEventListener('mouseout', function() {
            circle.setAttribute('stroke-width', '2');
        });

        svg.appendChild(circle);

        // Add label
        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', p.x);
        text.setAttribute('y', p.y);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dy', '0.3em');
        text.setAttribute('font-size', '12');
        text.setAttribute('font-weight', 'bold');
        text.setAttribute('fill', 'white');
        text.setAttribute('class', 'process-label');
        text.textContent = p.id;
        svg.appendChild(text);
    });

    // Draw resources
    graphData.mergedResources.forEach(r => {
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', r.x - GRAPH_CONFIG.resourceSize / 2);
        rect.setAttribute('y', r.y - GRAPH_CONFIG.resourceSize / 2);
        rect.setAttribute('width', GRAPH_CONFIG.resourceSize);
        rect.setAttribute('height', GRAPH_CONFIG.resourceSize);
        rect.setAttribute('fill', '#f39c12');
        rect.setAttribute('stroke', '#34495e');
        rect.setAttribute('stroke-width', '2');
        rect.setAttribute('rx', '4');
        rect.setAttribute('class', 'resource-node');

        rect.addEventListener('mouseover', function() {
            rect.setAttribute('stroke-width', '3');
        });
        rect.addEventListener('mouseout', function() {
            rect.setAttribute('stroke-width', '2');
        });

        svg.appendChild(rect);

        // Add label
        const text = document.createElementNS(SVG_NS, 'text');
        text.setAttribute('x', r.x);
        text.setAttribute('y', r.y);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dy', '0.3em');
        text.setAttribute('font-size', '11');
        text.setAttribute('font-weight', 'bold');
        text.setAttribute('fill', '#34495e');
        text.setAttribute('class', 'resource-label');
        text.textContent = r.id;
        svg.appendChild(text);
    });

    // Add system labels
    addSystemLabels();
    
    // Add separator line if we have both left and right data
    addSeparatorLine();
}

function addSystemLabels() {
    const svg = document.getElementById('deadlock-graph');
    const svgRect = svg.getBoundingClientRect();
    const svgWidth = svgRect.width;
    const midpoint = svgWidth / 2;

    // Only add labels if we have data
    if (graphData.mergedProcesses.length === 0 && graphData.mergedResources.length === 0) {
        return;
    }

    // Check if we have left side (real TOS) data
    const hasLeftData = graphData.mergedProcesses.some(p => p.position === 'left') || 
                        graphData.mergedResources.some(r => r.position === 'left');
    
    // Check if we have right side (simulated) data
    const hasRightData = graphData.mergedProcesses.some(p => p.system === 'simulated') || 
                         graphData.mergedResources.some(r => r.system === 'simulated');

    // Left label (Real TOS data)
    if (hasLeftData) {
        const leftLabel = document.createElementNS(SVG_NS, 'text');
        leftLabel.setAttribute('x', midpoint / 2);
        leftLabel.setAttribute('y', 20);
        leftLabel.setAttribute('text-anchor', 'middle');
        leftLabel.setAttribute('font-size', '14');
        leftLabel.setAttribute('font-weight', 'bold');
        leftLabel.setAttribute('fill', systemStatus.tosDeadlock ? '#e74c3c' : '#27ae60');
        leftLabel.textContent = `TOS Real Data ${systemStatus.tosDeadlock ? '⚠️' : '✓'}`;
        svg.appendChild(leftLabel);
    }

    // Right label (Simulated deadlock)
    if (hasRightData) {
        const rightLabel = document.createElementNS(SVG_NS, 'text');
        rightLabel.setAttribute('x', midpoint + midpoint / 2);
        rightLabel.setAttribute('y', 20);
        rightLabel.setAttribute('text-anchor', 'middle');
        rightLabel.setAttribute('font-size', '14');
        rightLabel.setAttribute('font-weight', 'bold');
        rightLabel.setAttribute('fill', '#e74c3c');
        rightLabel.textContent = 'Simulated Deadlock ⚠️';
        svg.appendChild(rightLabel);
    }

    // If only simulated data and no left data, center the label
    if (hasRightData && !hasLeftData) {
        const centerLabel = document.createElementNS(SVG_NS, 'text');
        centerLabel.setAttribute('x', svgWidth / 2);
        centerLabel.setAttribute('y', 20);
        centerLabel.setAttribute('text-anchor', 'middle');
        centerLabel.setAttribute('font-size', '16');
        centerLabel.setAttribute('font-weight', 'bold');
        centerLabel.setAttribute('fill', '#e74c3c');
        centerLabel.textContent = 'Synthetic Deadlock Demonstration';
        svg.appendChild(centerLabel);
    }
}

function addSeparatorLine() {
    const svg = document.getElementById('deadlock-graph');
    const svgRect = svg.getBoundingClientRect();
    const svgWidth = svgRect.width;
    const svgHeight = 400;
    
    // Check if we have both left and right data
    const hasLeftData = graphData.mergedProcesses.some(p => p.position === 'left') || 
                        graphData.mergedResources.some(r => r.position === 'left');
    const hasRightData = graphData.mergedProcesses.some(p => p.system === 'simulated') || 
                         graphData.mergedResources.some(r => r.system === 'simulated');
    
    if (hasLeftData && hasRightData) {
        // Draw vertical separator line
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', svgWidth / 2);
        line.setAttribute('y1', 40);
        line.setAttribute('x2', svgWidth / 2);
        line.setAttribute('y2', svgHeight - 20);
        line.setAttribute('stroke', '#ddd');
        line.setAttribute('stroke-width', '2');
        line.setAttribute('stroke-dasharray', '5,5');
        svg.appendChild(line);
    }
}

function findNode(nodeId) {
    const process = graphData.mergedProcesses.find(p => p.id === nodeId);
    if (process) return process;
    return graphData.mergedResources.find(r => r.id === nodeId);
}

// ============================================
// UI UPDATES
// ============================================
function updateSystemStatus() {
    const statusBadge = document.getElementById('system-status');
    const hasDeadlock = systemStatus.tosDeadlock || systemStatus.bankingDeadlock;
    
    if (hasDeadlock) {
        statusBadge.textContent = 'System Status: ⚠️ DEADLOCK DETECTED';
        statusBadge.className = 'badge bg-danger';
    } else {
        statusBadge.textContent = 'System Status: ✓ Normal';
        statusBadge.className = 'badge bg-success';
    }

    // Update messages
    logMessage(systemStatus.tosDeadlock ? 'warn' : 'info', systemStatus.tosMessage);
    if (systemStatus.bankingDeadlock) {
        logMessage('warn', systemStatus.bankingMessage);
    }
}

function startAutoRefresh() {
    setInterval(fetchDeadlockData, CONFIG.POLLING_INTERVAL);
}

function startPolling() {
    // Initial fetch
    fetchDeadlockData();
}

function logMessage(type, message) {
    const container = document.getElementById('logs-container');
    if (!container) return;

    const timestamp = new Date().toLocaleTimeString();
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    entry.innerHTML = `<span class="log-time">[${timestamp}]</span> <span class="log-text">${message}</span>`;

    container.appendChild(entry);
    container.scrollTop = container.scrollHeight;

    // Keep only last 50 entries
    while (container.children.length > 50) {
        container.removeChild(container.firstChild);
    }
}

function clearLogs() {
    const container = document.getElementById('logs-container');
    if (container) container.innerHTML = '';
}

// Button handlers
function simulateDeadlock() {
    logMessage('info', 'Triggering synthetic deadlock via TOS API...');
    
    // Set flag to stop auto-polling
    isShowingSimulation = true;
    
    // Call the backend API to trigger deadlock
    fetch(`${CONFIG.TOS_API}/trigger-deadlock`, {
        method: 'GET'
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            logMessage('success', `Synthetic deadlock created: ${data.message}`);
            if (data.cycle && data.cycle.length > 0) {
                logMessage('warn', `Cycle detected: ${data.cycle.join(' → ')}`);
            }
            
            // Create simulated graph data on the RIGHT side
            createSimulatedGraph(data);
            
            // DON'T fetch real data - just show simulated
            // The simulated graph is standalone for demonstration
        } else {
            logMessage('error', `Failed to create deadlock: ${data.message}`);
        }
    })
    .catch(error => {
        logMessage('error', `Error triggering deadlock: ${error.message}`);
    });
}

function createSimulatedGraph(data) {
    // Create synthetic deadlock visualization on RIGHT side
    const simulatedProcesses = [
        { id: 'P101', position: 'right', in_cycle: true, type: 'process', system: 'simulated' },
        { id: 'P102', position: 'right', in_cycle: true, type: 'process', system: 'simulated' },
        { id: 'P103', position: 'right', in_cycle: true, type: 'process', system: 'simulated' }
    ];
    
    const simulatedResources = [
        { id: 'R1', position: 'right', type: 'resource', system: 'simulated' },
        { id: 'R2', position: 'right', type: 'resource', system: 'simulated' },
        { id: 'R3', position: 'right', type: 'resource', system: 'simulated' }
    ];
    
    const simulatedEdges = [
        // P101 holds R1, requests R2
        { from: 'P101', to: 'R2', type: 'request', system: 'simulated' },
        { from: 'R1', to: 'P101', type: 'allocation', system: 'simulated' },
        // P102 holds R2, requests R3
        { from: 'P102', to: 'R3', type: 'request', system: 'simulated' },
        { from: 'R2', to: 'P102', type: 'allocation', system: 'simulated' },
        // P103 holds R3, requests R1 (completes cycle)
        { from: 'P103', to: 'R1', type: 'request', system: 'simulated' },
        { from: 'R3', to: 'P103', type: 'allocation', system: 'simulated' }
    ];
    
    // Add to merged data (will be positioned on right side)
    graphData.mergedProcesses = graphData.mergedProcesses.filter(p => p.system !== 'simulated');
    graphData.mergedResources = graphData.mergedResources.filter(r => r.system !== 'simulated');
    graphData.mergedEdges = graphData.mergedEdges.filter(e => e.system !== 'simulated');
    
    graphData.mergedProcesses.push(...simulatedProcesses);
    graphData.mergedResources.push(...simulatedResources);
    graphData.mergedEdges.push(...simulatedEdges);
    
    // Update status
    systemStatus.tosDeadlock = true;
    systemStatus.tosMessage = 'TOS: Simulated deadlock active';
    
    // Recalculate positions and render
    calculatePositions();
    renderGraph();
    updateSystemStatus();
}

function detectDeadlock() {
    logMessage('info', 'Clearing simulation and fetching real deadlock data...');
    
    // Clear simulation mode
    isShowingSimulation = false;
    
    // Clear all existing data first
    graphData.mergedProcesses = [];
    graphData.mergedResources = [];
    graphData.mergedEdges = [];
    graphData.tosData = null;
    graphData.bankingData = null;
    
    // Render empty state
    renderGraph();
    
    // Now fetch real data
    fetchDeadlockData();
}

function recoverSystem() {
    logMessage('info', 'Clearing deadlock visualization...');
    
    // Clear simulation mode
    isShowingSimulation = false;
    
    // Clear all data
    graphData.mergedProcesses = [];
    graphData.mergedResources = [];
    graphData.mergedEdges = [];
    graphData.tosData = null;
    graphData.bankingData = null;
    
    // Reset status
    systemStatus.tosDeadlock = false;
    systemStatus.bankingDeadlock = false;
    systemStatus.tosMessage = "System recovered";
    systemStatus.bankingMessage = "System recovered";
    
    // Render empty
    renderGraph();
    updateSystemStatus();
    
    logMessage('success', 'Deadlock cleared. System recovered.');
    logMessage('info', 'Note: In the kernel, recovery happens automatically by terminating victim process.');
}

function checkSafeState() {
    logMessage('info', 'Banker\'s Algorithm check not available in integrated visualizer.');
    logMessage('info', 'Banker\'s Algorithm runs internally in the kernel.');
}

function resetGraph() {
    isShowingSimulation = false; // Resume normal fetching
    graphData.mergedProcesses = [];
    graphData.mergedResources = [];
    graphData.mergedEdges = [];
    graphData.tosData = null;
    graphData.bankingData = null;
    renderGraph();
    logMessage('info', 'Graph reset. Auto-polling resumed.');
}
