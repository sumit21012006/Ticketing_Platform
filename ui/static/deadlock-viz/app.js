/**
 * OS Concepts Visualizer - JavaScript Application
 * 
 * This file contains all the logic for visualizing:
 * 1. Deadlock Detection using Resource Allocation Graph
 * 2. Deadlock Recovery by removing victim processes
 * 3. Banker's Algorithm for safe state detection
 */

// ============================================
// DATA STRUCTURES AND INITIALIZATION
// ============================================

// Deadlock Graph Data - Processes and Resources
let graphData = {
    processes: [],
    resources: [],
    edges: [] // {from, to, type: 'request' or 'allocation'}
};

// Banker's Algorithm Data
let bankerData = {
    available: [],
    processes: []
};

// System State
let systemState = {
    deadlockDetected: false,
    deadlockCycle: [],
    victimProcess: null
};

// SVG Namespace for creating SVG elements
const SVG_NS = "http://www.w3.org/2000/svg";

// Graph dimensions and positioning
const GRAPH_CONFIG = {
    processRadius: 25,
    resourceSize: 40,
    graphWidth: 0,
    graphHeight: 400,
    padding: 60
};

// ============================================
// INITIALIZATION - Called on page load
// ============================================

document.addEventListener('DOMContentLoaded', function() {
    initializeGraph();
    initializeBankerData();
    renderGraph();
    renderBankerTable();
    renderAvailableResources();
    addSVGMarkers();
    
    logMessage('info', 'System initialized successfully!');
    logMessage('info', 'Click "Simulate Deadlock" to create a deadlock scenario.');
});

/**
 * Initialize the deadlock graph with default processes and resources
 */
function initializeGraph() {
    // Create 4 processes
    graphData.processes = [
        { id: 'P1', x: 0, y: 0, requests: [], allocated: [] },
        { id: 'P2', x: 0, y: 0, requests: [], allocated: [] },
        { id: 'P3', x: 0, y: 0, requests: [], allocated: [] },
        { id: 'P4', x: 0, y: 0, requests: [], allocated: [] }
    ];

    // Create 4 resources
    graphData.resources = [
        { id: 'R1', x: 0, y: 0, instances: 1, allocated: [] },
        { id: 'R2', x: 0, y: 0, instances: 1, allocated: [] },
        { id: 'R3', x: 0, y: 0, instances: 1, allocated: [] },
        { id: 'R4', x: 0, y: 0, instances: 1, allocated: [] }
    ];

    // Initial edges (no deadlock state)
    graphData.edges = [
        // P1 holds R1, requests R2
        { from: 'P1', to: 'R2', type: 'request' },
        { from: 'R1', to: 'P1', type: 'allocation' },
        // P2 holds R2, requests R3
        { from: 'P2', to: 'R3', type: 'request' },
        { from: 'R2', to: 'P2', type: 'allocation' },
        // P3 holds R3, requests R4
        { from: 'P3', to: 'R4', type: 'request' },
        { from: 'R3', to: 'P3', type: 'allocation' },
        // P4 holds R4, requests R1
        { from: 'P4', to: 'R1', type: 'request' },
        { from: 'R4', to: 'P4', type: 'allocation' }
    ];

    calculatePositions();
}

/**
 * Calculate positions for processes and resources in the graph
 */
function calculatePositions() {
    const container = document.getElementById('graph-container');
    GRAPH_CONFIG.graphWidth = container.clientWidth - GRAPH_CONFIG.padding * 2;
    GRAPH_CONFIG.graphHeight = GRAPH_CONFIG.graphHeight - GRAPH_CONFIG.padding;

    const centerX = GRAPH_CONFIG.graphWidth / 2 + GRAPH_CONFIG.padding / 2;
    const centerY = GRAPH_CONFIG.graphHeight / 2 + GRAPH_CONFIG.padding / 2;

    // Position processes in a circle on the left side
    const processCount = graphData.processes.length;
    const processRadius = Math.min(GRAPH_CONFIG.graphWidth * 0.3, 150);
    
    graphData.processes.forEach((p, i) => {
        const angle = (Math.PI * 2 * i) / processCount - Math.PI / 2;
        p.x = centerX - 80 + Math.cos(angle) * processRadius * 0.7;
        p.y = centerY + Math.sin(angle) * processRadius * 0.7;
    });

    // Position resources in a circle on the right side
    const resourceCount = graphData.resources.length;
    const resourceRadius = Math.min(GRAPH_CONFIG.graphWidth * 0.3, 150);
    
    graphData.resources.forEach((r, i) => {
        const angle = (Math.PI * 2 * i) / resourceCount - Math.PI / 2;
        r.x = centerX + 80 + Math.cos(angle) * resourceRadius * 0.7;
        r.y = centerY + Math.sin(angle) * resourceRadius * 0.7;
    });
}

/**
 * Initialize Banker's Algorithm data with sample values
 */
function initializeBankerData() {
    // Available resources: [A, B, C]
    bankerData.available = [3, 3, 2];

    // Process data: Max resources needed and Currently Allocated
    bankerData.processes = [
        {
            id: 'P0',
            max: [7, 5, 3],
            allocated: [0, 1, 0],
            need: [7, 4, 3]
        },
        {
            id: 'P1',
            max: [3, 2, 2],
            allocated: [2, 0, 0],
            need: [1, 2, 2]
        },
        {
            id: 'P2',
            max: [9, 0, 2],
            allocated: [3, 0, 2],
            need: [6, 0, 0]
        },
        {
            id: 'P3',
            max: [2, 2, 2],
            allocated: [2, 1, 1],
            need: [0, 1, 1]
        },
        {
            id: 'P4',
            max: [4, 3, 3],
            allocated: [0, 0, 2],
            need: [4, 3, 1]
        }
    ];

    // Calculate Need = Max - Allocated
    bankerData.processes.forEach(p => {
        p.need = p.max.map((max, i) => max - p.allocated[i]);
    });
}

// ============================================
// SVG RENDERING FUNCTIONS
// ============================================

/**
 * Add arrow marker definitions to SVG
 */
function addSVGMarkers() {
    const svg = document.getElementById('deadlock-graph');
    
    const defs = document.createElementNS(SVG_NS, 'defs');
    
    // Request arrow marker (purple)
    const requestMarker = document.createElementNS(SVG_NS, 'marker');
    requestMarker.setAttribute('id', 'requestMarker');
    requestMarker.setAttribute('viewBox', '0 0 10 10');
    requestMarker.setAttribute('refX', '10');
    requestMarker.setAttribute('refY', '5');
    requestMarker.setAttribute('markerWidth', '6');
    requestMarker.setAttribute('markerHeight', '6');
    requestMarker.setAttribute('orient', 'auto-start-reverse');
    
    const requestPath = document.createElementNS(SVG_NS, 'path');
    requestPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    requestPath.setAttribute('fill', '#6f42c1');
    requestMarker.appendChild(requestPath);
    defs.appendChild(requestMarker);

    // Allocation arrow marker (teal)
    const allocationMarker = document.createElementNS(SVG_NS, 'marker');
    allocationMarker.setAttribute('id', 'allocationMarker');
    allocationMarker.setAttribute('viewBox', '0 0 10 10');
    allocationMarker.setAttribute('refX', '10');
    allocationMarker.setAttribute('refY', '5');
    allocationMarker.setAttribute('markerWidth', '6');
    allocationMarker.setAttribute('markerHeight', '6');
    allocationMarker.setAttribute('orient', 'auto-start-reverse');
    
    const allocationPath = document.createElementNS(SVG_NS, 'path');
    allocationPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    allocationPath.setAttribute('fill', '#20c997');
    allocationMarker.appendChild(allocationPath);
    defs.appendChild(allocationMarker);

    // Deadlock arrow marker (red)
    const deadlockMarker = document.createElementNS(SVG_NS, 'marker');
    deadlockMarker.setAttribute('id', 'deadlockMarker');
    deadlockMarker.setAttribute('viewBox', '0 0 10 10');
    deadlockMarker.setAttribute('refX', '10');
    deadlockMarker.setAttribute('refY', '5');
    deadlockMarker.setAttribute('markerWidth', '8');
    deadlockMarker.setAttribute('markerHeight', '8');
    deadlockMarker.setAttribute('orient', 'auto-start-reverse');
    
    const deadlockPath = document.createElementNS(SVG_NS, 'path');
    deadlockPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    deadlockPath.setAttribute('fill', '#dc3545');
    deadlockMarker.appendChild(deadlockPath);
    defs.appendChild(deadlockMarker);

    svg.appendChild(defs);
}

/**
 * Render the complete graph with processes, resources, and edges
 */
function renderGraph() {
    const svg = document.getElementById('deadlock-graph');
    
    // Clear existing content (except defs)
    const defs = svg.querySelector('defs');
    svg.innerHTML = '';
    if (defs) svg.appendChild(defs);

    // Create edges group (rendered first so they appear behind nodes)
    const edgesGroup = document.createElementNS(SVG_NS, 'g');
    edgesGroup.setAttribute('id', 'edges-group');
    svg.appendChild(edgesGroup);

    // Create nodes group
    const nodesGroup = document.createElementNS(SVG_NS, 'g');
    nodesGroup.setAttribute('id', 'nodes-group');
    svg.appendChild(nodesGroup);

    // Render edges
    graphData.edges.forEach((edge, index) => {
        renderEdge(edgesGroup, edge, index);
    });

    // Render processes
    graphData.processes.forEach(process => {
        if (!process.removed) {
            renderProcess(nodesGroup, process);
        }
    });

    // Render resources
    graphData.resources.forEach(resource => {
        if (!resource.removed) {
            renderResource(nodesGroup, resource);
        }
    });
}

/**
 * Render a process node (circle)
 */
function renderProcess(group, process) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', `process-node ${process.deadlock ? 'deadlock' : ''}`);
    g.setAttribute('id', `process-${process.id}`);
    g.setAttribute('transform', `translate(${process.x}, ${process.y})`);

    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('r', GRAPH_CONFIG.processRadius);
    
    const text = document.createElementNS(SVG_NS, 'text');
    text.textContent = process.id;
    text.setAttribute('dy', '4');

    g.appendChild(circle);
    g.appendChild(text);
    group.appendChild(g);

    // Add tooltip on hover
    g.addEventListener('mouseenter', (e) => showTooltip(e, `${process.id}: Process`));
    g.addEventListener('mouseleave', hideTooltip);
}

/**
 * Render a resource node (square)
 */
function renderResource(group, resource) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', `resource-node ${resource.deadlock ? 'deadlock' : ''}`);
    g.setAttribute('id', `resource-${resource.id}`);
    g.setAttribute('transform', `translate(${resource.x - GRAPH_CONFIG.resourceSize/2}, ${resource.y - GRAPH_CONFIG.resourceSize/2})`);

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('width', GRAPH_CONFIG.resourceSize);
    rect.setAttribute('height', GRAPH_CONFIG.resourceSize);
    
    const text = document.createElementNS(SVG_NS, 'text');
    text.textContent = resource.id;
    text.setAttribute('x', GRAPH_CONFIG.resourceSize / 2);
    text.setAttribute('y', GRAPH_CONFIG.resourceSize / 2);
    text.setAttribute('dy', '4');

    g.appendChild(rect);
    g.appendChild(text);
    group.appendChild(g);

    // Add tooltip on hover
    g.addEventListener('mouseenter', (e) => showTooltip(e, `${resource.id}: Resource (${resource.instances} instance${resource.instances > 1 ? 's' : ''})`));
    g.addEventListener('mouseleave', hideTooltip);
}

/**
 * Render an edge (arrow) between nodes
 */
function renderEdge(group, edge, index) {
    const fromNode = graphData.processes.find(p => p.id === edge.from) || 
                     graphData.resources.find(r => r.id === edge.from);
    const toNode = graphData.processes.find(p => p.id === edge.to) || 
                   graphData.resources.find(r => r.id === edge.to);

    if (!fromNode || !toNode || fromNode.removed || toNode.removed) return;

    // Calculate arrow endpoints
    const dx = toNode.x - fromNode.x;
    const dy = toNode.y - fromNode.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    
    // Offset start and end points to connect to node edges
    const startOffset = fromNode.requests ? GRAPH_CONFIG.processRadius : GRAPH_CONFIG.resourceSize / 2;
    const endOffset = toNode.requests ? GRAPH_CONFIG.processRadius : GRAPH_CONFIG.resourceSize / 2;
    
    const startX = fromNode.x + (dx / distance) * startOffset;
    const startY = fromNode.y + (dy / distance) * startOffset;
    const endX = toNode.x - (dx / distance) * endOffset;
    const endY = toNode.y - (dy / distance) * endOffset;

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', `edge ${edge.type}-edge ${edge.deadlock ? 'deadlock-edge' : ''}`);
    path.setAttribute('id', `edge-${index}`);
    
    // Create curved path for better visualization
    const midX = (startX + endX) / 2;
    const midY = (startY + endY) / 2;
    const offset = 20;
    
    // Perpendicular offset for curve
    const perpX = -dy / distance * offset;
    const perpY = dx / distance * offset;
    
    const d = `M ${startX} ${startY} Q ${midX + perpX} ${midY + perpY} ${endX} ${endY}`;
    path.setAttribute('d', d);

    group.appendChild(path);
}

// ============================================
// DEADLOCK DETECTION ALGORITHM
// ============================================

/**
 * Simulate a deadlock scenario by setting up circular wait
 */
function simulateDeadlock() {
    logMessage('info', 'Simulating deadlock scenario...');
    
    // Reset state
    resetDeadlockState();
    
    // Set up deadlock edges (circular wait)
    graphData.edges = [
        // P1 holds R1, requests R2
        { from: 'P1', to: 'R2', type: 'request' },
        { from: 'R1', to: 'P1', type: 'allocation' },
        // P2 holds R2, requests R3
        { from: 'P2', to: 'R3', type: 'request' },
        { from: 'R2', to: 'P2', type: 'allocation' },
        // P3 holds R3, requests R4
        { from: 'P3', to: 'R4', type: 'request' },
        { from: 'R3', to: 'P3', type: 'allocation' },
        // P4 holds R4, requests R1 (completes the cycle!)
        { from: 'P4', to: 'R1', type: 'request' },
        { from: 'R4', to: 'P4', type: 'allocation' }
    ];

    // Re-render the graph
    renderGraph();
    
    logMessage('warning', 'Deadlock scenario created! P1→R2→P2→R3→P3→R4→P4→R1→P1');
    logMessage('info', 'Click "Detect Deadlock" to find the cycle.');
    
    updateSystemStatus('normal');
}

/**
 * Detect deadlock by finding cycles in the resource allocation graph
 */
function detectDeadlock() {
    logMessage('info', 'Running deadlock detection algorithm...');
    
    // Build adjacency list from the graph
    const adjacencyList = {};
    const allNodes = [];
    
    // Add all processes and resources as nodes
    graphData.processes.forEach(p => {
        if (!p.removed) {
            allNodes.push(p.id);
            adjacencyList[p.id] = [];
        }
    });
    graphData.resources.forEach(r => {
        if (!r.removed) {
            allNodes.push(r.id);
            adjacencyList[r.id] = [];
        }
    });

    // Add edges to adjacency list
    graphData.edges.forEach(edge => {
        const fromNode = graphData.processes.find(p => p.id === edge.from) || 
                         graphData.resources.find(r => r.id === edge.from);
        if (fromNode && !fromNode.removed) {
            adjacencyList[edge.from].push(edge.to);
        }
    });

    // Detect cycle using DFS
    const visited = new Set();
    const recursionStack = new Set();
    const cycle = [];
    let cycleFound = false;

    function dfs(node, path) {
        if (cycleFound) return;
        
        visited.add(node);
        recursionStack.add(node);
        path.push(node);

        const neighbors = adjacencyList[node] || [];
        for (const neighbor of neighbors) {
            if (!visited.has(neighbor)) {
                dfs(neighbor, path);
            } else if (recursionStack.has(neighbor)) {
                // Cycle detected!
                const cycleStartIndex = path.indexOf(neighbor);
                cycle.push(...path.slice(cycleStartIndex));
                cycle.push(neighbor); // Complete the cycle
                cycleFound = true;
                return;
            }
        }

        path.pop();
        recursionStack.delete(node);
    }

    // Run DFS from each unvisited node
    for (const node of allNodes) {
        if (!visited.has(node)) {
            dfs(node, []);
            if (cycleFound) break;
        }
    }

    if (cycleFound) {
        // Highlight the deadlock cycle
        highlightDeadlockCycle(cycle);
        
        // Show modal with deadlock information
        showDeadlockModal(true, cycle);
        
        // Update system state
        systemState.deadlockDetected = true;
        systemState.deadlockCycle = cycle;
        
        // Enable recovery button
        document.getElementById('btn-recover').disabled = false;
        
        updateSystemStatus('deadlock');
        
        logMessage('deadlock', `⚠️ DEADLOCK DETECTED! Cycle: ${cycle.join(' → ')}`);
    } else {
        // No deadlock found
        showDeadlockModal(false, []);
        updateSystemStatus('normal');
        logMessage('success', 'No deadlock detected. System is in a safe state.');
    }
}

/**
 * Highlight nodes and edges that are part of the deadlock cycle
 */
function highlightDeadlockCycle(cycle) {
    // Mark nodes as deadlock
    cycle.forEach(nodeId => {
        const process = graphData.processes.find(p => p.id === nodeId);
        const resource = graphData.resources.find(r => r.id === nodeId);
        
        if (process) process.deadlock = true;
        if (resource) resource.deadlock = true;
    });

    // Mark edges as deadlock
    for (let i = 0; i < cycle.length - 1; i++) {
        const from = cycle[i];
        const to = cycle[i + 1];
        
        const edge = graphData.edges.find(e => e.from === from && e.to === to);
        if (edge) edge.deadlock = true;
    }

    // Re-render with highlights
    renderGraph();
}

/**
 * Show deadlock detection result modal
 */
function showDeadlockModal(detected, cycle) {
    const modal = new bootstrap.Modal(document.getElementById('deadlockModal'));
    const modalContent = document.getElementById('modal-content');
    const modalBody = document.getElementById('modal-body');
    const modalTitle = document.getElementById('deadlockModalLabel');

    if (detected) {
        modalContent.classList.add('deadlock-detected');
        modalTitle.innerHTML = '<i class="fas fa-exclamation-triangle me-2"></i>Deadlock Detected!';
        
        const cycleDisplay = cycle.join(' → ');
        const involvedProcesses = cycle.filter(n => n.startsWith('P'));
        const involvedResources = cycle.filter(n => n.startsWith('R'));
        
        modalBody.innerHTML = `
            <div class="alert-box danger">
                <i class="fas fa-times-circle fa-2x"></i>
                <div>
                    <strong>System is in DEADLOCK state!</strong>
                    <p class="mb-0 mt-2">A circular wait condition has been detected.</p>
                </div>
            </div>
            <h6 class="mt-3">Deadlock Cycle:</h6>
            <div class="sequence-display">
                ${cycle.map((node, i) => `
                    <div class="sequence-step" style="animation-delay: ${i * 0.1}s; background: ${node.startsWith('P') ? 'linear-gradient(135deg, #dc3545 0%, #c82333 100%)' : 'linear-gradient(135deg, #fd7e14 0%, #e06a00 100%)'}">
                        ${node}
                    </div>
                    ${i < cycle.length - 1 ? '<span class="sequence-arrow" style="animation-delay: ' + (i * 0.1 + 0.05) + 's">→</span>' : ''}
                `).join('')}
            </div>
            <h6 class="mt-3">Involved Processes: <span class="badge bg-danger">${involvedProcesses.join(', ')}</span></h6>
            <h6>Involved Resources: <span class="badge bg-warning text-dark">${involvedResources.join(', ')}</span></h6>
            <p class="mt-3 text-muted">
                <i class="fas fa-info-circle me-1"></i>
                Click "Recover System" to terminate a victim process and break the deadlock.
            </p>
        `;
    } else {
        modalContent.classList.add('no-deadlock');
        modalTitle.innerHTML = '<i class="fas fa-check-circle me-2"></i>No Deadlock';
        
        modalBody.innerHTML = `
            <div class="alert-box success">
                <i class="fas fa-check-circle fa-2x"></i>
                <div>
                    <strong>System is SAFE!</strong>
                    <p class="mb-0 mt-2">No circular wait condition detected.</p>
                </div>
            </div>
            <p class="mt-3 text-muted">
                <i class="fas fa-info-circle me-1"></i>
                The resource allocation graph does not contain any cycles.
                All processes can eventually complete their execution.
            </p>
        `;
    }

    modal.show();
}

// ============================================
// DEADLOCK RECOVERY
// ============================================

/**
 * Recover from deadlock by removing a victim process
 */
function recoverSystem() {
    if (!systemState.deadlockDetected) {
        logMessage('warning', 'No deadlock to recover from!');
        return;
    }

    logMessage('info', 'Initiating deadlock recovery...');
    
    // Select a victim process (the one with highest process number in the cycle)
    const cycleProcesses = systemState.deadlockCycle.filter(n => n.startsWith('P'));
    const victimId = cycleProcesses[cycleProcesses.length - 1];
    
    systemState.victimProcess = victimId;
    
    logMessage('warning', `Selected victim: ${victimId}`);
    
    // Find and remove the victim process
    const victimProcess = graphData.processes.find(p => p.id === victimId);
    if (victimProcess) {
        victimProcess.removed = true;
        
        // Remove all edges connected to this process
        graphData.edges = graphData.edges.filter(edge => 
            edge.from !== victimId && edge.to !== victimId
        );
        
        // Clear deadlock flags
        resetDeadlockState();
        
        // Re-render the graph
        renderGraph();
        
        // Update system state
        systemState.deadlockDetected = false;
        systemState.deadlockCycle = [];
        
        // Disable recovery button
        document.getElementById('btn-recover').disabled = true;
        
        updateSystemStatus('recovered');
        
        logMessage('success', `Process ${victimId} terminated. Deadlock resolved!`);
        logMessage('info', 'System has recovered. You can simulate a new deadlock or reset the graph.');
        
        // Show recovery modal
        showRecoveryModal(victimId);
    }
}

/**
 * Show recovery result modal
 */
function showRecoveryModal(victimId) {
    const modal = new bootstrap.Modal(document.getElementById('deadlockModal'));
    const modalContent = document.getElementById('modal-content');
    const modalBody = document.getElementById('modal-body');
    const modalTitle = document.getElementById('deadlockModalLabel');

    modalContent.classList.remove('deadlock-detected');
    modalContent.classList.add('no-deadlock');
    modalTitle.innerHTML = '<i class="fas fa-medkit me-2"></i>System Recovered';
    
    modalBody.innerHTML = `
        <div class="alert-box success">
            <i class="fas fa-check-circle fa-2x"></i>
            <div>
                <strong>Deadlock Resolved!</strong>
                <p class="mb-0 mt-2">System has been successfully recovered.</p>
            </div>
        </div>
        <h6 class="mt-3">Recovery Action:</h6>
        <p>Process <span class="badge bg-danger">${victimId}</span> was selected as the victim and terminated.</p>
        <p class="text-muted">
            <i class="fas fa-info-circle me-1"></i>
            The resources held by ${victimId} have been released and can now be allocated to other processes.
            The circular wait condition has been broken.
        </p>
    `;

    modal.show();
}

/**
 * Reset all deadlock-related state
 */
function resetDeadlockState() {
    graphData.processes.forEach(p => {
        p.deadlock = false;
        p.removed = false;
    });
    graphData.resources.forEach(r => {
        r.deadlock = false;
        r.removed = false;
    });
    graphData.edges.forEach(e => {
        e.deadlock = false;
    });
}

/**
 * Reset the graph to initial state
 */
function resetGraph() {
    logMessage('info', 'Resetting graph to initial state...');
    
    initializeGraph();
    resetDeadlockState();
    systemState.deadlockDetected = false;
    systemState.deadlockCycle = [];
    systemState.victimProcess = null;
    
    renderGraph();
    updateSystemStatus('normal');
    
    document.getElementById('btn-recover').disabled = true;
    
    logMessage('success', 'Graph reset complete!');
}

// ============================================
// BANKER'S ALGORITHM
// ============================================

/**
 * Render the Banker's Algorithm table
 */
function renderBankerTable() {
    const tbody = document.getElementById('banker-tbody');
    tbody.innerHTML = '';

    bankerData.processes.forEach((process, index) => {
        const row = document.createElement('tr');
        row.setAttribute('id', `banker-row-${process.id}`);
        
        row.innerHTML = `
            <td><strong>${process.id}</strong></td>
            <td><span class="resource-array">${process.max.map(v => `<span class="resource-value">${v}</span>`).join('')}</span></td>
            <td><span class="resource-array">${process.allocated.map(v => `<span class="resource-value">${v}</span>`).join('')}</span></td>
            <td><span class="resource-array">${process.need.map(v => `<span class="resource-value">${v}</span>`).join('')}</span></td>
        `;
        
        tbody.appendChild(row);
    });
}

/**
 * Render available resources badges
 */
function renderAvailableResources() {
    const container = document.getElementById('available-resources');
    const resourceNames = ['A', 'B', 'C'];
    
    let html = '<h6 class="text-primary"><i class="fas fa-boxes me-1"></i>Available Resources</h6><div class="resource-badges">';
    
    bankerData.available.forEach((count, index) => {
        html += `
            <div class="resource-badge" style="animation-delay: ${index * 0.1}s">
                <i class="fas fa-cube"></i>
                R${resourceNames[index]}: ${count}
            </div>
        `;
    });
    
    html += '</div>';
    container.innerHTML = html;
}

/**
 * Check if the system is in a safe state using Banker's Algorithm
 */
function checkSafeState() {
    logMessage('info', 'Running Banker\'s Algorithm to check safe state...');
    
    // Create copies of data for simulation
    const work = [...bankerData.available];
    const finish = new Array(bankerData.processes.length).fill(false);
    const safeSequence = [];
    const processes = bankerData.processes.map(p => ({...p, need: [...p.need], allocated: [...p.allocated]}));
    
    let found = true;
    let iteration = 0;
    const maxIterations = processes.length;
    
    while (safeSequence.length < processes.length && found) {
        found = false;
        iteration++;
        
        for (let i = 0; i < processes.length; i++) {
            if (!finish[i]) {
                // Check if process's need can be satisfied with available work
                const needSatisfied = processes[i].need.every((need, j) => need <= work[j]);
                
                if (needSatisfied) {
                    // Process can complete - add to safe sequence
                    safeSequence.push(processes[i].id);
                    finish[i] = true;
                    
                    // Release process's allocated resources back to work
                    processes[i].allocated.forEach((alloc, j) => {
                        work[j] += alloc;
                    });
                    
                    logMessage('info', `Iteration ${iteration}: ${processes[i].id} can complete. New Work: [${work.join(', ')}]`);
                    found = true;
                }
            }
        }
    }

    // Check if all processes finished (safe state)
    const isSafe = safeSequence.length === processes.length;
    
    if (isSafe) {
        logMessage('success', `System is in SAFE state! Safe sequence: ${safeSequence.join(' → ')}`);
        showSafeStateModal(true, safeSequence);
        highlightSafeSequence(safeSequence);
    } else {
        logMessage('error', 'System is in UNSAFE state! No safe sequence exists.');
        showSafeStateModal(false, safeSequence);
    }
    
    updateSystemStatus(isSafe ? 'normal' : 'warning');
}

/**
 * Show safe state analysis modal
 */
function showSafeStateModal(isSafe, sequence) {
    const modal = new bootstrap.Modal(document.getElementById('safeStateModal'));
    const modalContent = document.getElementById('safe-modal-content');
    const modalBody = document.getElementById('safe-modal-body');
    const modalTitle = document.getElementById('safeStateModalLabel');

    if (isSafe) {
        modalContent.classList.remove('unsafe');
        modalContent.classList.add('safe');
        modalTitle.innerHTML = '<i class="fas fa-check-circle me-2"></i>Safe State Confirmed';
        
        modalBody.innerHTML = `
            <div class="alert-box success">
                <i class="fas fa-shield-alt fa-2x"></i>
                <div>
                    <strong>System is in a SAFE State!</strong>
                    <p class="mb-0 mt-2">All processes can complete execution without deadlock.</p>
                </div>
            </div>
            <h6 class="mt-3">Safe Sequence:</h6>
            <div class="sequence-display">
                ${sequence.map((proc, i) => `
                    <div class="sequence-step" style="animation-delay: ${i * 0.15}s">
                        ${proc}
                    </div>
                    ${i < sequence.length - 1 ? '<span class="sequence-arrow" style="animation-delay: ' + (i * 0.15 + 0.075) + 's">→</span>' : ''}
                `).join('')}
            </div>
            <p class="text-muted mt-3">
                <i class="fas fa-info-circle me-1"></i>
                The system can allocate resources to each process in this order without causing a deadlock.
            </p>
        `;
    } else {
        modalContent.classList.remove('safe');
        modalContent.classList.add('unsafe');
        modalTitle.innerHTML = '<i class="fas fa-exclamation-triangle me-2"></i>Unsafe State Detected';
        
        const partialSequence = sequence.length > 0 ? sequence.join(' → ') : 'None';
        
        modalBody.innerHTML = `
            <div class="alert-box danger">
                <i class="fas fa-times-circle fa-2x"></i>
                <div>
                    <strong>System is in an UNSAFE State!</strong>
                    <p class="mb-0 mt-2">Deadlock may occur if resources are not managed carefully.</p>
                </div>
            </div>
            <h6 class="mt-3">Partial Safe Sequence:</h6>
            <div class="sequence-display">
                ${sequence.length > 0 ? sequence.map((proc, i) => `
                    <div class="sequence-step" style="animation-delay: ${i * 0.15}s; background: linear-gradient(135deg, #ffc107 0%, #ff9800 100%);">
                        ${proc}
                    </div>
                    ${i < sequence.length - 1 ? '<span class="sequence-arrow" style="animation-delay: ' + (i * 0.15 + 0.075) + 's">→</span>' : ''}
                `).join('') : '<p class="text-muted">No processes can be safely scheduled.</p>'}
            </div>
            <p class="text-muted mt-3">
                <i class="fas fa-exclamation-triangle me-1"></i>
                The system cannot guarantee that all processes will complete. Consider denying some resource requests.
            </p>
        `;
    }

    modal.show();
}

/**
 * Highlight rows in the Banker's table that are part of the safe sequence
 */
function highlightSafeSequence(sequence) {
    // Remove previous highlights
    document.querySelectorAll('.safe-sequence').forEach(el => el.classList.remove('safe-sequence'));
    
    // Add highlight with animation delay
    sequence.forEach((procId, index) => {
        const row = document.getElementById(`banker-row-${procId}`);
        if (row) {
            setTimeout(() => {
                row.classList.add('safe-sequence');
            }, index * 150);
        }
    });
}

// ============================================
// UTILITY FUNCTIONS
// ============================================

/**
 * Update the system status badge
 */
function updateSystemStatus(status) {
    const badge = document.getElementById('system-status');
    
    badge.classList.remove('normal', 'deadlock', 'recovered');
    
    switch (status) {
        case 'normal':
            badge.textContent = 'System Status: Normal';
            badge.classList.add('normal');
            break;
        case 'deadlock':
            badge.textContent = 'System Status: DEADLOCK';
            badge.classList.add('deadlock');
            break;
        case 'recovered':
            badge.textContent = 'System Status: Recovered';
            badge.classList.add('recovered');
            break;
        case 'warning':
            badge.textContent = 'System Status: Unsafe';
            badge.classList.add('recovered');
            break;
    }
}

/**
 * Add a message to the logs panel
 */
function logMessage(type, message) {
    const container = document.getElementById('logs-container');
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    
    const time = new Date().toLocaleTimeString('en-US', { 
        hour12: false, 
        hour: '2-digit', 
        minute: '2-digit', 
        second: '2-digit' 
    });
    
    entry.innerHTML = `
        <span class="log-time">[${time}]</span>
        <span class="log-message">${message}</span>
    `;
    
    container.appendChild(entry);
    
    // Auto-scroll to bottom
    container.scrollTop = container.scrollHeight;
}

/**
 * Clear all log messages
 */
function clearLogs() {
    const container = document.getElementById('logs-container');
    container.innerHTML = `
        <div class="log-entry info">
            <span class="log-time">[System]</span>
            <span class="log-message">Logs cleared.</span>
        </div>
    `;
}

/**
 * Show tooltip on node hover
 */
function showTooltip(event, text) {
    // Create tooltip if it doesn't exist
    let tooltip = document.querySelector('.node-tooltip');
    if (!tooltip) {
        tooltip = document.createElement('div');
        tooltip.className = 'node-tooltip';
        document.body.appendChild(tooltip);
    }
    
    tooltip.textContent = text;
    tooltip.classList.add('visible');
    
    // Position tooltip near cursor
    const rect = event.target.getBoundingClientRect();
    tooltip.style.left = (rect.left + rect.width / 2 - tooltip.offsetWidth / 2) + 'px';
    tooltip.style.top = (rect.top - tooltip.offsetHeight - 10) + 'px';
}

/**
 * Hide tooltip
 */
function hideTooltip() {
    const tooltip = document.querySelector('.node-tooltip');
    if (tooltip) {
        tooltip.classList.remove('visible');
    }
}

// ============================================
// WINDOW RESIZE HANDLER
// ============================================

let resizeTimeout;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
        calculatePositions();
        renderGraph();
    }, 250);
});